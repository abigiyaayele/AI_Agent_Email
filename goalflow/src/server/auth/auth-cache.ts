/**
 * A short-lived, per-server-process memory of who a session cookie belongs to, so that clicking
 * from page to page doesn't wait on a database round trip just to look up the session again.
 *
 * Safety rules (see getAuth in session.ts):
 * - Page renders use it. Server actions (anything that changes data) check the session in the
 *   database, except that the page Next re-renders right after an action may reuse the lookup
 *   that action made (at most 1 s old). Route handlers always check (getFreshAuth).
 * - Entries expire after AUTH_CACHE_MS (default 20 s). Signing out, a password change or reset,
 *   new preferences or name, and account deletion clear this process's entries straight away;
 *   other server processes forget them within that time.
 * - Only the session token's SHA-256 hash is kept, as in the database.
 *
 * No Next.js imports here, so services and scripts can call the forget functions.
 */
import type { Preferences, User } from "@/server/db/schema";

export type CachedAuth = { user: Pick<User, "id" | "email" | "name">; prefs: Preferences };

const TTL_MS = Number(process.env.AUTH_CACHE_MS ?? 20_000);
const MAX_ENTRIES = 5_000;

const store = ((globalThis as unknown as { __goalflowAuthCache?: Map<string, { auth: CachedAuth; at: number; until: number }> }).__goalflowAuthCache ??= new Map());

/** The remembered lookup, if it is still valid and (when `maxAgeMs` is given) at most that old. */
export function recallAuth(tokenHash: string, maxAgeMs?: number): CachedAuth | null {
  if (TTL_MS <= 0) return null;
  const hit = store.get(tokenHash);
  if (!hit) return null;
  const now = Date.now();
  if (hit.until <= now) {
    store.delete(tokenHash);
    return null;
  }
  if (maxAgeMs !== undefined && now - hit.at > maxAgeMs) return null;
  return hit.auth;
}

export function rememberAuth(tokenHash: string, auth: CachedAuth, sessionExpiresAt: Date) {
  if (TTL_MS <= 0) return;
  if (store.size >= MAX_ENTRIES) {
    // Maps keep insertion order: drop the oldest entries first.
    for (const key of store.keys()) {
      store.delete(key);
      if (store.size < MAX_ENTRIES * 0.9) break;
    }
  }
  const now = Date.now();
  store.set(tokenHash, { auth, at: now, until: Math.min(now + TTL_MS, sessionExpiresAt.getTime()) });
}

export function forgetSession(tokenHash: string) {
  store.delete(tokenHash);
}

/** Call after anything that changes who someone is, what they see, or whether they may sign in. */
export function forgetUser(userId: string) {
  for (const [key, entry] of store) if (entry.auth.user.id === userId) store.delete(key);
}
