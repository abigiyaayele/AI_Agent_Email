import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/server/db/client";
import { forgetSession, recallAuth, rememberAuth } from "./auth-cache";
import { sessions, userPreferences, users, type Preferences, type User } from "@/server/db/schema";

export const SESSION_COOKIE = "gf_session";
const SESSION_DAYS = 30;
const REFRESH_AFTER_MS = 24 * 3600 * 1000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Create a session row and set an httpOnly cookie. Only the token's hash is stored. */
export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  const ua = (await headers()).get("user-agent")?.slice(0, 300) ?? null;
  await db().insert(sessions).values({ userId, tokenHash: hashToken(token), expiresAt, userAgent: ua });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    forgetSession(hashToken(token));
    await db().delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }
  jar.delete(SESSION_COOKIE);
}

export type AuthContext = { user: Pick<User, "id" | "email" | "name">; prefs: Preferences };

/**
 * Resolve the signed-in user from the session cookie. Cached per request.
 *
 * Page renders may reuse a lookup from the last few seconds (see auth-cache.ts), which saves a
 * database round trip on every page. Server actions always look the session up afresh.
 */
export const getAuth = cache(async (): Promise<AuthContext | null> => lookupAuth(!(await headers()).has("next-action")));

/** Always checks the session in the database. Use in route handlers, which may change data. */
export const getFreshAuth = cache(async (): Promise<AuthContext | null> => lookupAuth(false));

async function lookupAuth(mayReuse: boolean): Promise<AuthContext | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const tokenHash = hashToken(token);
  // Page renders may reuse a recent lookup. Actions only reuse one made in the last second, which
  // is the lookup the same action made just before Next re-renders the page it changed.
  const hit = recallAuth(tokenHash, mayReuse ? undefined : 1_000);
  if (hit) return hit;
  const rows = await db()
    .select({ session: sessions, user: { id: users.id, email: users.email, name: users.name }, prefs: userPreferences })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(userPreferences, eq(userPreferences.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, new Date())))
    .limit(1);
  const row = rows[0];
  if (!row) {
    forgetSession(tokenHash);
    return null;
  }
  if (Date.now() - row.session.lastSeenAt.getTime() > REFRESH_AFTER_MS) {
    // Sliding expiry, at most once a day per session.
    await db()
      .update(sessions)
      .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000) })
      .where(eq(sessions.id, row.session.id));
  }
  const auth = { user: row.user, prefs: row.prefs };
  rememberAuth(tokenHash, auth, row.session.expiresAt);
  return auth;
}

/** Use in server components and actions: never trust a client-supplied user id. */
export async function requireAuth(): Promise<AuthContext> {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  return auth;
}

export async function purgeExpiredSessions() {
  await db().delete(sessions).where(lt(sessions.expiresAt, new Date()));
}
