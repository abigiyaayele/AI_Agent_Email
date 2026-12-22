import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import { MCP_SCOPES, type McpScope } from "@/lib/constants";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { audit } from "@/server/services/audit";
import { issueMcpToken, MCP_TOKEN_PREFIX } from "@/server/services/mcp-tokens";
import {
  ClientError,
  isLoopbackRedirect,
  purgeUnusedClients,
  redirectUriMatches,
  resolveClient,
  type ResolvedClient,
} from "./clients";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CODE_TTL_SECONDS,
  issuer,
  mcpResource,
  OFFLINE_ACCESS,
  REFRESH_TOKEN_TTL_SECONDS,
} from "./config";

/**
 * The OAuth 2.1 authorization server that lets outside apps (Claude, Claude Code, other MCP
 * clients) connect to a person's GoalFlow. The person signs in, sees which app is asking and where
 * it will send them back, and approves. The app then gets a short-lived access token that works
 * only at /api/mcp, where every tool call is authorized again. Nothing here lets an app change
 * data: the most an app can do is propose, and the person accepts in GoalFlow.
 */

export const CODE_PREFIX = "gfa_";
export const REFRESH_PREFIX = "gfr_";
/** A refresh token used again within this window is treated as a client retry, not theft. */
const REUSE_GRACE_MS = 60_000;

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const newSecret = (prefix: string) =>
  prefix + randomBytes(32).toString("base64url");

export class OAuthFlowError extends Error {
  constructor(
    public readonly code:
      | "invalid_request"
      | "invalid_grant"
      | "invalid_scope"
      | "invalid_client"
      | "unsupported_grant_type"
      | "unsupported_response_type"
      | "access_denied"
      | "invalid_target",
    message: string,
  ) {
    super(message);
    this.name = "OAuthFlowError";
  }
}

/* ----------------------------------------------------------------------------------------------
 * Scopes and resource
 * -------------------------------------------------------------------------------------------- */

/** Parse a requested scope string. Read access is always included; offline_access is accepted and dropped. */
export function parseScopes(scope: string | null | undefined): McpScope[] {
  const words = (scope ?? "").split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...MCP_SCOPES];
  const out = new Set<McpScope>(["goalflow.read"]);
  for (const w of words) {
    if (w === OFFLINE_ACCESS) continue;
    if (!(MCP_SCOPES as readonly string[]).includes(w))
      throw new OAuthFlowError(
        "invalid_scope",
        `Unknown scope "${w.slice(0, 50)}".`,
      );
    out.add(w as McpScope);
  }
  return MCP_SCOPES.filter((x) => out.has(x));
}

const normalizeResource = (r: string) =>
  r.replace(/#.*$/, "").replace(/\/$/, "");

/** RFC 8707: the only resource GoalFlow issues tokens for is its own MCP endpoint. */
export function checkResource(resource: string | null | undefined): string {
  const expected = mcpResource();
  if (!resource) return expected;
  if (normalizeResource(resource) !== normalizeResource(expected)) {
    throw new OAuthFlowError(
      "invalid_target",
      "Tokens can only be issued for GoalFlow's MCP endpoint.",
    );
  }
  return expected;
}

/* ----------------------------------------------------------------------------------------------
 * Authorization request
 * -------------------------------------------------------------------------------------------- */

export const AUTHORIZE_PARAMS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "state",
  "scope",
  "code_challenge",
  "code_challenge_method",
  "resource",
] as const;
export type AuthorizeParams = Partial<
  Record<(typeof AUTHORIZE_PARAMS)[number], string>
>;

export type ValidAuthorizeRequest = {
  client: ResolvedClient;
  redirectUri: string;
  state: string | null;
  scopes: McpScope[];
  codeChallenge: string;
  resource: string;
  /** True when every redirect URI the app has is on the person's own computer. */
  loopbackOnly: boolean;
};

export type AuthorizeCheck =
  /** Do not redirect: the app or its redirect URI could not be trusted. Show the message instead. */
  | { kind: "fatal"; message: string }
  /** Send the person back to the app with an OAuth error. */
  | { kind: "error"; redirectTo: string }
  | { kind: "ok"; request: ValidAuthorizeRequest };

/** Append the response parameters, including iss (RFC 9207), to the app's redirect URI. */
export function buildRedirect(
  redirectUri: string,
  params: Record<string, string | null | undefined>,
): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params))
    if (v != null) u.searchParams.set(k, v);
  u.searchParams.set("iss", issuer());
  return u.toString();
}

const pick = (p: AuthorizeParams, k: keyof AuthorizeParams) =>
  typeof p[k] === "string" ? (p[k] as string) : null;

export async function checkAuthorizeRequest(
  params: AuthorizeParams,
  now = new Date(),
): Promise<AuthorizeCheck> {
  const clientId = pick(params, "client_id");
  const redirectUri = pick(params, "redirect_uri");
  if (!clientId)
    return {
      kind: "fatal",
      message: "The app did not say who it is (client_id is missing).",
    };
  let client: ResolvedClient;
  try {
    client = await resolveClient(clientId, now);
  } catch (err) {
    return {
      kind: "fatal",
      message:
        err instanceof ClientError
          ? err.message
          : "GoalFlow could not verify this app.",
    };
  }
  if (!redirectUri)
    return {
      kind: "fatal",
      message:
        "The app did not say where to send you back (redirect_uri is missing).",
    };
  if (!redirectUriMatches(client.redirectUris, redirectUri)) {
    return {
      kind: "fatal",
      message:
        "The app asked to send you back to an address it has not registered, so GoalFlow stopped here.",
    };
  }

  const state = pick(params, "state");
  // Errors go back to the app only when its identity is published at its own https address.
  // A self-registered app could otherwise use GoalFlow as an open redirector (RFC 9700 4.11.2).
  const fail = (error: string, description: string): AuthorizeCheck =>
    client.kind === "cimd"
      ? {
          kind: "error",
          redirectTo: buildRedirect(redirectUri, {
            error,
            error_description: description,
            state,
          }),
        }
      : {
          kind: "fatal",
          message: `The app's request was invalid: ${description}`,
        };
  if (state && state.length > 1000)
    return fail("invalid_request", "state is too long.");
  if (pick(params, "response_type") !== "code")
    return fail(
      "unsupported_response_type",
      "Only response_type=code is supported.",
    );
  const challenge = pick(params, "code_challenge");
  if (!challenge || pick(params, "code_challenge_method") !== "S256")
    return fail(
      "invalid_request",
      "PKCE with code_challenge_method=S256 is required.",
    );
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge))
    return fail(
      "invalid_request",
      "code_challenge must be a base64url SHA-256 value.",
    );
  let scopes: McpScope[];
  let resource: string;
  try {
    scopes = parseScopes(pick(params, "scope"));
    resource = checkResource(pick(params, "resource"));
  } catch (err) {
    if (err instanceof OAuthFlowError) return fail(err.code, err.message);
    throw err;
  }
  const loopbackOnly = client.redirectUris.every((u) => {
    try {
      return isLoopbackRedirect(new URL(u));
    } catch {
      return false;
    }
  });
  return {
    kind: "ok",
    request: {
      client,
      redirectUri,
      state,
      scopes,
      codeChallenge: challenge,
      resource,
      loopbackOnly,
    },
  };
}

/**
 * The person approved. Records (or updates) their grant for this app and returns the redirect
 * carrying a single-use code. `granted` may be narrower than what the app asked for.
 */
export async function approveAuthorization(
  userId: string,
  req: ValidAuthorizeRequest,
  granted: McpScope[],
  now = new Date(),
): Promise<string> {
  const scopes = MCP_SCOPES.filter(
    (x) =>
      x === "goalflow.read" || (granted.includes(x) && req.scopes.includes(x)),
  );
  const code = newSecret(CODE_PREFIX);
  await db().transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: s.oauthGrants.id })
      .from(s.oauthGrants)
      .where(
        and(
          eq(s.oauthGrants.userId, userId),
          eq(s.oauthGrants.clientId, req.client.clientId),
          isNull(s.oauthGrants.revokedAt),
        ),
      );
    let grantId: string;
    if (existing) {
      grantId = existing.id;
      await tx
        .update(s.oauthGrants)
        .set({ scopes })
        .where(eq(s.oauthGrants.id, grantId));
    } else {
      const [row] = await tx
        .insert(s.oauthGrants)
        .values({
          userId,
          clientId: req.client.clientId,
          scopes,
          createdAt: now,
        })
        .returning({ id: s.oauthGrants.id });
      grantId = row!.id;
    }
    await tx.insert(s.oauthCodes).values({
      codeHash: sha256(code),
      userId,
      grantId,
      clientId: req.client.clientId,
      redirectUri: req.redirectUri,
      codeChallenge: req.codeChallenge,
      scopes,
      resource: req.resource,
      expiresAt: new Date(now.getTime() + CODE_TTL_SECONDS * 1000),
      createdAt: now,
    });
    await audit(
      tx,
      userId,
      "oauth_grant",
      grantId,
      existing ? "reauthorized" : "connected",
      { client: req.client.clientName, clientId: req.client.clientId, scopes },
    );
  });
  return buildRedirect(req.redirectUri, { code, state: req.state });
}

export function denyAuthorization(req: ValidAuthorizeRequest): string {
  return buildRedirect(req.redirectUri, {
    error: "access_denied",
    error_description: "The person declined.",
    state: req.state,
  });
}

/* ----------------------------------------------------------------------------------------------
 * Token endpoint
 * -------------------------------------------------------------------------------------------- */

export type TokenResponse = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

async function issueTokens(
  ex: Executor,
  userId: string,
  grantId: string,
  clientId: string,
  scopes: McpScope[],
  now: Date,
): Promise<TokenResponse> {
  const access = await issueMcpToken(
    userId,
    clientId,
    scopes,
    ACCESS_TOKEN_TTL_SECONDS,
    now,
    { grantId, ex },
  );
  const refresh = newSecret(REFRESH_PREFIX);
  await ex.insert(s.oauthRefreshTokens).values({
    tokenHash: sha256(refresh),
    userId,
    grantId,
    scopes,
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000),
    createdAt: now,
  });
  return {
    access_token: access.token,
    token_type: "Bearer",
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refresh,
    scope: scopes.join(" "),
  };
}

function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const computed = Buffer.from(
    createHash("sha256").update(verifier).digest("base64url"),
  );
  const expected = Buffer.from(challenge);
  return (
    computed.length === expected.length && timingSafeEqual(computed, expected)
  );
}

/** Revoke a grant and everything issued under it. Used for removal in Settings and on token theft. */
async function revokeGrantInTx(ex: Executor, grantId: string, now: Date) {
  await ex
    .update(s.oauthGrants)
    .set({ revokedAt: now })
    .where(and(eq(s.oauthGrants.id, grantId), isNull(s.oauthGrants.revokedAt)));
  await ex
    .update(s.mcpTokens)
    .set({ revokedAt: now })
    .where(
      and(eq(s.mcpTokens.grantId, grantId), isNull(s.mcpTokens.revokedAt)),
    );
  await ex
    .delete(s.oauthRefreshTokens)
    .where(eq(s.oauthRefreshTokens.grantId, grantId));
  await ex.delete(s.oauthCodes).where(eq(s.oauthCodes.grantId, grantId));
}

type TxOutcome = { ok: TokenResponse } | { error: OAuthFlowError };

/**
 * Run a token-endpoint transaction that may need to commit even when the request fails (a used
 * code is burned, a stolen token's grant is revoked), then throw the failure afterwards.
 */
async function settle(
  run: (
    tx: Executor,
    fail: (code: OAuthFlowError["code"], message: string) => TxOutcome,
  ) => Promise<TxOutcome>,
): Promise<TokenResponse> {
  const outcome = await db().transaction((tx) =>
    run(tx, (code, message) => ({ error: new OAuthFlowError(code, message) })),
  );
  if ("error" in outcome) throw outcome.error;
  return outcome.ok;
}

export async function exchangeAuthorizationCode(
  p: {
    code?: string | null;
    code_verifier?: string | null;
    redirect_uri?: string | null;
    client_id?: string | null;
    resource?: string | null;
  },
  now = new Date(),
): Promise<TokenResponse> {
  if (!p.code || !p.code_verifier || !p.redirect_uri || !p.client_id) {
    throw new OAuthFlowError(
      "invalid_request",
      "code, code_verifier, redirect_uri and client_id are required.",
    );
  }
  if (!p.code.startsWith(CODE_PREFIX) || p.code.length > 200)
    throw new OAuthFlowError("invalid_grant", "The code is invalid.");
  const codeHash = sha256(p.code);
  return settle(async (tx, fail) => {
    const [row] = await tx
      .update(s.oauthCodes)
      .set({ usedAt: now })
      .where(
        and(eq(s.oauthCodes.codeHash, codeHash), isNull(s.oauthCodes.usedAt)),
      )
      .returning();
    if (!row) {
      const [used] = await tx
        .select()
        .from(s.oauthCodes)
        .where(eq(s.oauthCodes.codeHash, codeHash));
      if (used) {
        // A code presented twice may have been intercepted: shut the grant down (RFC 9700 4.2.1).
        await revokeGrantInTx(tx, used.grantId, now);
        await audit(
          tx,
          used.userId,
          "oauth_grant",
          used.grantId,
          "revoked_code_reuse",
        );
      }
      return fail("invalid_grant", "The code is invalid or was already used.");
    }
    // From here the code is burned, whatever happens next.
    if (row.expiresAt <= now)
      return fail("invalid_grant", "The code has expired.");
    if (row.clientId !== p.client_id)
      return fail("invalid_grant", "The code was issued to a different app.");
    if (row.redirectUri !== p.redirect_uri)
      return fail(
        "invalid_grant",
        "redirect_uri does not match the authorization request.",
      );
    if (!pkceMatches(p.code_verifier!, row.codeChallenge))
      return fail("invalid_grant", "code_verifier does not match.");
    if (
      p.resource &&
      normalizeResource(p.resource) !== normalizeResource(row.resource)
    )
      return fail(
        "invalid_target",
        "resource does not match the authorization request.",
      );
    const [grant] = await tx
      .select()
      .from(s.oauthGrants)
      .where(eq(s.oauthGrants.id, row.grantId));
    if (!grant || grant.revokedAt)
      return fail("invalid_grant", "This connection was removed.");
    const scopes = row.scopes.filter((x): x is McpScope =>
      (MCP_SCOPES as readonly string[]).includes(x),
    );
    return {
      ok: await issueTokens(
        tx,
        row.userId,
        row.grantId,
        row.clientId,
        scopes,
        now,
      ),
    };
  });
}

export async function refreshAccessToken(
  p: {
    refresh_token?: string | null;
    client_id?: string | null;
    scope?: string | null;
    resource?: string | null;
  },
  now = new Date(),
): Promise<TokenResponse> {
  // OAuth 2.1: a public client identifies itself with client_id on every token request.
  if (!p.refresh_token || !p.client_id)
    throw new OAuthFlowError(
      "invalid_request",
      "refresh_token and client_id are required.",
    );
  if (
    !p.refresh_token.startsWith(REFRESH_PREFIX) ||
    p.refresh_token.length > 200
  )
    throw new OAuthFlowError("invalid_grant", "The refresh token is invalid.");
  if (p.resource) checkResource(p.resource);
  const tokenHash = sha256(p.refresh_token);
  const asked = p.scope ? parseScopes(p.scope) : null;
  return settle(async (tx, fail) => {
    const [row] = await tx
      .update(s.oauthRefreshTokens)
      .set({ usedAt: now })
      .where(
        and(
          eq(s.oauthRefreshTokens.tokenHash, tokenHash),
          isNull(s.oauthRefreshTokens.usedAt),
          gt(s.oauthRefreshTokens.expiresAt, now),
        ),
      )
      .returning();
    if (!row) {
      const [old] = await tx
        .select()
        .from(s.oauthRefreshTokens)
        .where(eq(s.oauthRefreshTokens.tokenHash, tokenHash));
      if (
        old?.usedAt &&
        now.getTime() - old.usedAt.getTime() > REUSE_GRACE_MS
      ) {
        // An old refresh token came back: someone else may hold a copy. Sign the app out (OAuth 2.1 4.3.1).
        await revokeGrantInTx(tx, old.grantId, now);
        await audit(
          tx,
          old.userId,
          "oauth_grant",
          old.grantId,
          "revoked_refresh_reuse",
        );
      }
      return fail(
        "invalid_grant",
        "The refresh token is invalid, expired or already used.",
      );
    }
    const [grant] = await tx
      .select()
      .from(s.oauthGrants)
      .where(eq(s.oauthGrants.id, row.grantId));
    if (!grant || grant.revokedAt)
      return fail("invalid_grant", "This connection was removed.");
    if (p.client_id !== grant.clientId)
      return fail(
        "invalid_grant",
        "The refresh token was issued to a different app.",
      );
    let scopes = row.scopes.filter(
      (x): x is McpScope =>
        (MCP_SCOPES as readonly string[]).includes(x) &&
        grant.scopes.includes(x),
    );
    if (asked) {
      if (asked.some((x) => !scopes.includes(x)))
        return fail("invalid_scope", "A refresh cannot add scopes.");
      scopes = asked;
    }
    if (scopes.length === 0)
      return fail("invalid_grant", "This connection has no access left.");
    return {
      ok: await issueTokens(
        tx,
        row.userId,
        row.grantId,
        grant.clientId,
        scopes,
        now,
      ),
    };
  });
}

/** RFC 7009. Revoking a refresh token ends the whole connection; an access token only itself. */
export async function revokeToken(
  token: string | null | undefined,
  clientId?: string | null,
  now = new Date(),
) {
  if (!token || token.length > 200) return;
  if (token.startsWith(REFRESH_PREFIX)) {
    const [row] = await db()
      .select()
      .from(s.oauthRefreshTokens)
      .where(eq(s.oauthRefreshTokens.tokenHash, sha256(token)));
    if (!row) return;
    const [grant] = await db()
      .select()
      .from(s.oauthGrants)
      .where(eq(s.oauthGrants.id, row.grantId));
    if (!grant || (clientId && grant.clientId !== clientId)) return;
    await db().transaction(async (tx) => {
      await revokeGrantInTx(tx, row.grantId, now);
      await audit(tx, row.userId, "oauth_grant", row.grantId, "revoked_by_app");
    });
  } else if (token.startsWith(MCP_TOKEN_PREFIX)) {
    const [row] = await db()
      .select()
      .from(s.mcpTokens)
      .where(eq(s.mcpTokens.tokenHash, sha256(token)));
    if (!row?.grantId || (clientId && row.client !== clientId)) return;
    await db()
      .update(s.mcpTokens)
      .set({ revokedAt: now })
      .where(and(eq(s.mcpTokens.id, row.id), isNull(s.mcpTokens.revokedAt)));
  }
}

/* ----------------------------------------------------------------------------------------------
 * Connected apps (Settings)
 * -------------------------------------------------------------------------------------------- */

export type ConnectedApp = {
  grantId: string;
  clientId: string;
  name: string;
  kind: string;
  scopes: string[];
  connectedAt: Date;
  lastUsedAt: Date | null;
};

export async function listConnectedApps(
  userId: string,
): Promise<ConnectedApp[]> {
  const rows = await db()
    .select({ g: s.oauthGrants, c: s.oauthClients })
    .from(s.oauthGrants)
    .innerJoin(
      s.oauthClients,
      eq(s.oauthClients.clientId, s.oauthGrants.clientId),
    )
    .where(
      and(eq(s.oauthGrants.userId, userId), isNull(s.oauthGrants.revokedAt)),
    )
    .orderBy(desc(s.oauthGrants.createdAt));
  return rows.map(({ g, c }) => ({
    grantId: g.id,
    clientId: g.clientId,
    name: c.clientName,
    kind: c.kind,
    scopes: g.scopes,
    connectedAt: g.createdAt,
    lastUsedAt: g.lastUsedAt,
  }));
}

/** Remove an app: its tokens stop working on the next request. Returns false if there was nothing to remove. */
export async function disconnectApp(
  userId: string,
  grantId: string,
  now = new Date(),
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [grant] = await tx
      .select()
      .from(s.oauthGrants)
      .where(
        and(
          eq(s.oauthGrants.id, grantId),
          eq(s.oauthGrants.userId, userId),
          isNull(s.oauthGrants.revokedAt),
        ),
      );
    if (!grant) return false;
    await revokeGrantInTx(tx, grant.id, now);
    await audit(tx, userId, "oauth_grant", grant.id, "disconnected", {
      clientId: grant.clientId,
    });
    return true;
  });
}

/** Housekeeping, run with the other cron jobs. */
export async function purgeOAuth(now = new Date()) {
  const dayAgo = new Date(now.getTime() - 86_400_000);
  await db().delete(s.oauthCodes).where(lt(s.oauthCodes.expiresAt, dayAgo));
  await db()
    .delete(s.oauthRefreshTokens)
    .where(
      or(
        lt(s.oauthRefreshTokens.expiresAt, now),
        and(
          isNotNull(s.oauthRefreshTokens.usedAt),
          lt(s.oauthRefreshTokens.usedAt, dayAgo),
        ),
      ),
    );
  await purgeUnusedClients(now);
}
