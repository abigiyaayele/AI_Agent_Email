import { createHash, randomBytes } from "node:crypto";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { MCP_SCOPES, type McpScope } from "@/lib/constants";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";

/**
 * Short-lived bearer tokens for the MCP endpoint. Only the SHA-256 hash is stored. The in-app chat
 * issues one per reply (a few minutes, revoked when the reply is done), so every tool call the model
 * makes is authorized again by /api/mcp with the person's own identity and scopes.
 */
export const MCP_TOKEN_PREFIX = "gfm_";
export const CHAT_TOKEN_TTL_SECONDS = 5 * 60;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export type McpPrincipal = { tokenId: string; userId: string; client: string; scopes: McpScope[]; expiresAt: Date; grantId: string | null };

const TOUCH_EVERY_MS = 5 * 60_000;

export async function issueMcpToken(
  userId: string,
  client: string,
  scopes: McpScope[],
  ttlSeconds = CHAT_TOKEN_TTL_SECONDS,
  now = new Date(),
  opts: { grantId?: string; ex?: Executor } = {},
) {
  const token = MCP_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  const [row] = await (opts.ex ?? db())
    .insert(s.mcpTokens)
    .values({ userId, tokenHash: hash(token), client: client.slice(0, 500), scopes: [...new Set(scopes)], expiresAt, grantId: opts.grantId ?? null })
    .returning({ id: s.mcpTokens.id });
  return { token, id: row!.id, expiresAt };
}

/**
 * Returns who the token belongs to, or null if it is unknown, expired or revoked. A token issued to
 * an outside app also stops working as soon as the person removes that app in Settings.
 */
export async function verifyMcpToken(token: string, now = new Date()): Promise<McpPrincipal | null> {
  if (!token.startsWith(MCP_TOKEN_PREFIX) || token.length > 200) return null;
  const [found] = await db()
    .select({ t: s.mcpTokens, grantRevokedAt: s.oauthGrants.revokedAt, grantLastUsedAt: s.oauthGrants.lastUsedAt, grantScopes: s.oauthGrants.scopes })
    .from(s.mcpTokens)
    .leftJoin(s.oauthGrants, eq(s.oauthGrants.id, s.mcpTokens.grantId))
    .where(eq(s.mcpTokens.tokenHash, hash(token)));
  if (!found) return null;
  const row = found.t;
  if (row.revokedAt || row.expiresAt <= now) return null;
  if (row.grantId && found.grantRevokedAt) return null;
  if (row.grantId && (!found.grantLastUsedAt || now.getTime() - found.grantLastUsedAt.getTime() > TOUCH_EVERY_MS)) {
    await db().update(s.oauthGrants).set({ lastUsedAt: now }).where(eq(s.oauthGrants.id, row.grantId));
  }
  // A person can narrow an app's access by approving it again; live tokens follow at once.
  const scopes = row.scopes.filter(
    (x): x is McpScope => (MCP_SCOPES as readonly string[]).includes(x) && (!row.grantId || (found.grantScopes ?? []).includes(x)),
  );
  return { tokenId: row.id, userId: row.userId, client: row.client, scopes, expiresAt: row.expiresAt, grantId: row.grantId };
}

export async function revokeMcpToken(id: string, now = new Date()) {
  await db().update(s.mcpTokens).set({ revokedAt: now }).where(and(eq(s.mcpTokens.id, id), isNull(s.mcpTokens.revokedAt)));
}

/** Housekeeping: drop tokens that expired or were revoked more than a day ago. */
export async function purgeMcpTokens(now = new Date()) {
  const cutoff = new Date(now.getTime() - 24 * 3600 * 1000);
  await db()
    .delete(s.mcpTokens)
    .where(or(lt(s.mcpTokens.expiresAt, cutoff), lt(s.mcpTokens.revokedAt, cutoff)));
}
