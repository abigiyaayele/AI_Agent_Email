import { createHash, randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { connectMcp } from "@/server/mcp/client";
import { handleMcpRequest } from "@/server/mcp/server";
import {
  publicAddressesFor,
  redirectUriMatches,
  resolveClient,
  setClientDocumentFetcherForTesting,
} from "@/server/oauth/clients";
import {
  authorizationServerMetadata,
  mcpResource,
  protectedResourceMetadata,
} from "@/server/oauth/config";
import {
  registrationEndpoint,
  revocationEndpoint,
  tokenEndpoint,
} from "@/server/oauth/http";
import {
  approveAuthorization,
  checkAuthorizeRequest,
  disconnectApp,
  listConnectedApps,
  refreshAccessToken,
  type AuthorizeParams,
  type TokenResponse,
  type ValidAuthorizeRequest,
} from "@/server/oauth/service";
import { verifyMcpToken } from "@/server/services/mcp-tokens";
import { makeUser, resetDb } from "./helpers";

const CLIENT_ID = "https://app.example.com/oauth/client.json";
const REDIRECT = "https://app.example.com/callback";
const LOOPBACK_CLIENT_ID = "https://cli.example.com/client.json";

const docs: Record<string, unknown> = {
  [CLIENT_ID]: {
    client_id: CLIENT_ID,
    client_name: "Example App",
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: "none",
  },
  [LOOPBACK_CLIENT_ID]: {
    client_id: LOOPBACK_CLIENT_ID,
    client_name: "Example CLI",
    redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
  },
  "https://evil.example.com/client.json": {
    client_id: CLIENT_ID,
    client_name: "Impostor",
    redirect_uris: ["https://evil.example.com/cb"],
  },
};
let fetches = 0;

beforeEach(async () => {
  await resetDb();
  fetches = 0;
  setClientDocumentFetcherForTesting(async (url) => {
    fetches++;
    const doc = docs[url];
    return doc
      ? { status: 200, cacheControl: "max-age=600", body: JSON.stringify(doc) }
      : { status: 404, cacheControl: null, body: "" };
  });
});
afterEach(() => setClientDocumentFetcherForTesting(null));
afterAll(closeDb);

const pkce = () => {
  const verifier = randomBytes(32).toString("base64url");
  return {
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
  };
};

const baseParams = (
  challenge: string,
  extra: AuthorizeParams = {},
): AuthorizeParams => ({
  response_type: "code",
  client_id: CLIENT_ID,
  redirect_uri: REDIRECT,
  state: "xyz",
  code_challenge: challenge,
  code_challenge_method: "S256",
  scope: "goalflow.read goalflow.propose",
  resource: mcpResource(),
  ...extra,
});

async function validRequest(
  params: AuthorizeParams,
): Promise<ValidAuthorizeRequest> {
  const check = await checkAuthorizeRequest(params);
  if (check.kind !== "ok")
    throw new Error(`expected ok, got ${JSON.stringify(check)}`);
  return check.request;
}

const form = (fields: Record<string, string>) =>
  new Request("http://localhost:3002/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });

async function connect(
  userId: string,
  opts: {
    scopes?: ("goalflow.read" | "goalflow.propose")[];
    params?: AuthorizeParams;
  } = {},
) {
  const { verifier, challenge } = pkce();
  const req = await validRequest(baseParams(challenge, opts.params));
  const location = new URL(
    await approveAuthorization(
      userId,
      req,
      opts.scopes ?? ["goalflow.read", "goalflow.propose"],
    ),
  );
  const code = location.searchParams.get("code")!;
  const res = await tokenEndpoint(
    form({
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: req.redirectUri,
      client_id: req.client.clientId,
      resource: mcpResource(),
    }),
  );
  return { res, location, code, verifier, req };
}

const mcpCall = (token: string) =>
  handleMcpRequest(
    new Request("http://localhost:3002/api/mcp", {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
    }),
  );

describe("discovery", () => {
  it("publishes protected resource and authorization server metadata that point at each other", () => {
    const prm = protectedResourceMetadata();
    const as = authorizationServerMetadata();
    expect(prm.resource).toBe(mcpResource());
    expect(prm.authorization_servers).toEqual([as.issuer]);
    expect(prm.scopes_supported).toEqual(["goalflow.read", "goalflow.propose"]);
    expect(as.code_challenge_methods_supported).toEqual(["S256"]);
    expect(as.token_endpoint_auth_methods_supported).toContain("none");
    expect(as.client_id_metadata_document_supported).toBe(true);
    expect(as.authorization_response_iss_parameter_supported).toBe(true);
    expect(as.registration_endpoint).toMatch(/\/oauth\/register$/);
  });

  it("answers an unauthenticated MCP request with a 401 that names the metadata URL", async () => {
    const res = await handleMcpRequest(
      new Request("http://localhost:3002/api/mcp", {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/list",
          params: {},
        }),
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
      }),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(
      'resource_metadata="http://localhost:3002/.well-known/oauth-protected-resource/api/mcp"',
    );
  });
});

describe("authorization request", () => {
  it("accepts a valid request from a metadata-document app and caches the document", async () => {
    const req = await validRequest(baseParams(pkce().challenge));
    expect(req.client.clientName).toBe("Example App");
    expect(req.scopes).toEqual(["goalflow.read", "goalflow.propose"]);
    expect(req.loopbackOnly).toBe(false);
    await resolveClient(CLIENT_ID);
    expect(fetches).toBe(1);
  });

  it("refuses to redirect for an unknown app, a mismatched document or an unregistered redirect", async () => {
    const c = pkce().challenge;
    expect(
      (
        await checkAuthorizeRequest(
          baseParams(c, { client_id: "https://nowhere.example.com/x.json" }),
        )
      ).kind,
    ).toBe("fatal");
    expect(
      (
        await checkAuthorizeRequest(
          baseParams(c, { client_id: "https://evil.example.com/client.json" }),
        )
      ).kind,
    ).toBe("fatal");
    expect(
      (
        await checkAuthorizeRequest(
          baseParams(c, { redirect_uri: "https://attacker.example.net/cb" }),
        )
      ).kind,
    ).toBe("fatal");
    expect(
      (await checkAuthorizeRequest(baseParams(c, { client_id: "gfc_unknown" })))
        .kind,
    ).toBe("fatal");
    expect(
      (
        await checkAuthorizeRequest(
          baseParams(c, { client_id: "https://app.example.com/" }),
        )
      ).kind,
    ).toBe("fatal");
  });

  it("never fetches metadata from private addresses", async () => {
    setClientDocumentFetcherForTesting(null);
    const check = await checkAuthorizeRequest(
      baseParams(pkce().challenge, {
        client_id: "https://127.0.0.1/client.json",
      }),
    );
    expect(check).toMatchObject({
      kind: "fatal",
      message: expect.stringContaining("private network"),
    });
    // A name that resolves to the local machine is refused the same way.
    for (const id of [
      "https://localhost/client.json",
      "https://[::1]/client.json",
    ]) {
      expect(
        await checkAuthorizeRequest(
          baseParams(pkce().challenge, { client_id: id }),
        ),
      ).toMatchObject({ kind: "fatal" });
    }
    await expect(publicAddressesFor("10.1.2.3")).rejects.toThrow(
      /private network/,
    );
    await expect(publicAddressesFor("169.254.169.254")).rejects.toThrow(
      /private network/,
    );
    expect(await publicAddressesFor("93.184.215.14")).toHaveLength(1);
  });

  it("sends protocol errors back to the app, with state and iss", async () => {
    const noPkce = await checkAuthorizeRequest(
      baseParams("", { code_challenge_method: "plain" }),
    );
    expect(noPkce.kind).toBe("error");
    const u = new URL((noPkce as { redirectTo: string }).redirectTo);
    expect(u.origin + u.pathname).toBe(REDIRECT);
    expect(u.searchParams.get("error")).toBe("invalid_request");
    expect(u.searchParams.get("state")).toBe("xyz");
    expect(u.searchParams.get("iss")).toBe("http://localhost:3002");

    const otherResource = await checkAuthorizeRequest(
      baseParams(pkce().challenge, {
        resource: "https://other.example.com/mcp",
      }),
    );
    expect(
      new URL(
        (otherResource as { redirectTo: string }).redirectTo,
      ).searchParams.get("error"),
    ).toBe("invalid_target");
    const badScope = await checkAuthorizeRequest(
      baseParams(pkce().challenge, { scope: "goalflow.read goalflow.admin" }),
    );
    expect(
      new URL((badScope as { redirectTo: string }).redirectTo).searchParams.get(
        "error",
      ),
    ).toBe("invalid_scope");
  });

  it("matches loopback redirects on any port and flags loopback-only apps", async () => {
    expect(
      redirectUriMatches(
        ["http://localhost/callback"],
        "http://localhost:53682/callback",
      ),
    ).toBe(true);
    expect(
      redirectUriMatches(
        ["http://localhost/callback"],
        "http://localhost:53682/other",
      ),
    ).toBe(false);
    expect(
      redirectUriMatches(
        ["https://a.example.com/cb"],
        "https://a.example.com:8443/cb",
      ),
    ).toBe(false);
    const req = await validRequest(
      baseParams(pkce().challenge, {
        client_id: LOOPBACK_CLIENT_ID,
        redirect_uri: "http://127.0.0.1:41234/callback",
      }),
    );
    expect(req.loopbackOnly).toBe(true);
  });
});

describe("token endpoint", () => {
  it("exchanges a code for tokens that work at /api/mcp with the granted scopes only", async () => {
    const u = await makeUser();
    const { res, location } = await connect(u.id, {
      scopes: ["goalflow.read"],
    });
    expect(location.searchParams.get("state")).toBe("xyz");
    expect(location.searchParams.get("iss")).toBe("http://localhost:3002");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const tokens = (await res.json()) as TokenResponse;
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.scope).toBe("goalflow.read");
    expect(tokens.refresh_token).toMatch(/^gfr_/);

    const client = await connectMcp(tokens.access_token);
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toContain("get_today");
    expect(names).not.toContain("propose_tasks");
    await client.close();

    const apps = await listConnectedApps(u.id);
    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({
      name: "Example App",
      scopes: ["goalflow.read"],
      kind: "cimd",
    });
    expect(apps[0]!.lastUsedAt).not.toBeNull();
  });

  it("rejects a wrong PKCE verifier and burns the code", async () => {
    const u = await makeUser();
    const { verifier, challenge } = pkce();
    const req = await validRequest(baseParams(challenge));
    const code = new URL(
      await approveAuthorization(u.id, req, ["goalflow.read"]),
    ).searchParams.get("code")!;
    const wrong = await tokenEndpoint(
      form({
        grant_type: "authorization_code",
        code,
        code_verifier: pkce().verifier,
        redirect_uri: REDIRECT,
        client_id: CLIENT_ID,
      }),
    );
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: string }).error).toBe(
      "invalid_grant",
    );
    const retry = await tokenEndpoint(
      form({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
        client_id: CLIENT_ID,
      }),
    );
    expect(retry.status).toBe(400);
  });

  it("revokes the connection when a code is used twice", async () => {
    const u = await makeUser();
    const { res, code, verifier } = await connect(u.id);
    const tokens = (await res.json()) as TokenResponse;
    const again = await tokenEndpoint(
      form({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
        client_id: CLIENT_ID,
      }),
    );
    expect(again.status).toBe(400);
    expect(await verifyMcpToken(tokens.access_token)).toBeNull();
    expect(await listConnectedApps(u.id)).toEqual([]);
  });

  it("checks client_id and redirect_uri against the original request", async () => {
    const u = await makeUser();
    const { verifier, challenge } = pkce();
    const req = await validRequest(baseParams(challenge));
    const code = new URL(
      await approveAuthorization(u.id, req, ["goalflow.read"]),
    ).searchParams.get("code")!;
    const res = await tokenEndpoint(
      form({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
        client_id: LOOPBACK_CLIENT_ID,
      }),
    );
    expect(res.status).toBe(400);
  });

  it("refuses expired codes, JSON bodies, client secrets and unknown grants", async () => {
    const u = await makeUser();
    const { verifier, challenge } = pkce();
    const req = await validRequest(baseParams(challenge));
    const past = new Date(Date.now() - 10 * 60_000);
    const code = new URL(
      await approveAuthorization(u.id, req, ["goalflow.read"], past),
    ).searchParams.get("code")!;
    const expired = await tokenEndpoint(
      form({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
        client_id: CLIENT_ID,
      }),
    );
    expect(
      ((await expired.json()) as { error_description: string })
        .error_description,
    ).toMatch(/expired/);

    const json = await tokenEndpoint(
      new Request("http://x/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(json.status).toBe(400);
    const secret = await tokenEndpoint(
      form({ grant_type: "authorization_code", client_secret: "s" }),
    );
    expect(secret.status).toBe(401);
    const unknown = await tokenEndpoint(form({ grant_type: "password" }));
    expect(((await unknown.json()) as { error: string }).error).toBe(
      "unsupported_grant_type",
    );
  });

  it("requires the app's client_id on refresh and refuses another app's", async () => {
    const u = await makeUser();
    const t = (await (await connect(u.id)).res.json()) as TokenResponse;
    await expect(
      refreshAccessToken({ refresh_token: t.refresh_token }),
    ).rejects.toThrow(/client_id/);
    await expect(
      refreshAccessToken({
        refresh_token: t.refresh_token,
        client_id: LOOPBACK_CLIENT_ID,
      }),
    ).rejects.toThrow(/different app/);
  });

  it("rotates refresh tokens and signs the app out when an old one comes back", async () => {
    const u = await makeUser();
    const first = (await (await connect(u.id)).res.json()) as TokenResponse;
    const t0 = new Date();
    const second = await refreshAccessToken(
      { refresh_token: first.refresh_token, client_id: CLIENT_ID },
      t0,
    );
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(await verifyMcpToken(second.access_token)).not.toBeNull();

    // A quick retry of the same token is refused but does not end the connection.
    await expect(
      refreshAccessToken(
        { refresh_token: first.refresh_token, client_id: CLIENT_ID },
        new Date(t0.getTime() + 5_000),
      ),
    ).rejects.toThrow();
    expect(await listConnectedApps(u.id)).toHaveLength(1);

    // Narrowing scopes is allowed; widening is not.
    const narrowed = await refreshAccessToken(
      {
        refresh_token: second.refresh_token,
        client_id: CLIENT_ID,
        scope: "goalflow.read",
      },
      new Date(t0.getTime() + 10_000),
    );
    expect(narrowed.scope).toBe("goalflow.read");
    await expect(
      refreshAccessToken(
        {
          refresh_token: narrowed.refresh_token,
          client_id: CLIENT_ID,
          scope: "goalflow.read goalflow.propose",
        },
        new Date(t0.getTime() + 11_000),
      ),
    ).rejects.toThrow(/cannot add scopes/);

    // Much later, the first token shows up again: treat it as stolen.
    await expect(
      refreshAccessToken(
        { refresh_token: first.refresh_token, client_id: CLIENT_ID },
        new Date(t0.getTime() + 10 * 60_000),
      ),
    ).rejects.toThrow();
    expect(await listConnectedApps(u.id)).toEqual([]);
    expect(await verifyMcpToken(second.access_token)).toBeNull();
  });
});

describe("dynamic registration", () => {
  it("shows request errors on GoalFlow instead of redirecting to a self-registered app", async () => {
    const res = await registrationEndpoint(
      new Request("http://x/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Redirector",
          redirect_uris: ["https://phish.example.net/landing"],
        }),
      }),
    );
    const { client_id } = (await res.json()) as { client_id: string };
    const check = await checkAuthorizeRequest(
      baseParams("", {
        client_id,
        redirect_uri: "https://phish.example.net/landing",
        code_challenge_method: "plain",
      }),
    );
    expect(check.kind).toBe("fatal");
  });

  it("registers a public client and lets it connect", async () => {
    const res = await registrationEndpoint(
      new Request("http://x/oauth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Old Client",
          redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
          token_endpoint_auth_method: "client_secret_basic",
        }),
      }),
    );
    expect(res.status).toBe(201);
    const reg = (await res.json()) as {
      client_id: string;
      token_endpoint_auth_method: string;
    };
    expect(reg.client_id).toMatch(/^gfc_/);
    expect(reg.token_endpoint_auth_method).toBe("none");

    const u = await makeUser();
    const { res: tokenRes } = await connect(u.id, {
      params: {
        client_id: reg.client_id,
        redirect_uri: "https://claude.ai/api/mcp/auth_callback",
      },
    });
    expect(tokenRes.status).toBe(200);
    expect((await listConnectedApps(u.id))[0]).toMatchObject({
      name: "Old Client",
      kind: "dcr",
    });
  });

  it("rejects unsafe redirect URIs", async () => {
    for (const uri of [
      "http://example.com/cb",
      "javascript:alert(1)",
      "https://a.example.com/cb#frag",
    ]) {
      const res = await registrationEndpoint(
        new Request("http://x/oauth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ redirect_uris: [uri] }),
        }),
      );
      expect(res.status).toBe(400);
    }
  });
});

describe("connected apps", () => {
  it("removing an app stops its tokens at once, and only the owner can remove it", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const tokens = (await (await connect(a.id)).res.json()) as TokenResponse;
    const [app] = await listConnectedApps(a.id);
    expect(await disconnectApp(b.id, app!.grantId)).toBe(false);
    expect((await mcpCall(tokens.access_token)).status).toBe(200);

    expect(await disconnectApp(a.id, app!.grantId)).toBe(true);
    expect((await mcpCall(tokens.access_token)).status).toBe(401);
    await expect(
      refreshAccessToken({
        refresh_token: tokens.refresh_token,
        client_id: CLIENT_ID,
      }),
    ).rejects.toThrow();
    expect(await listConnectedApps(a.id)).toEqual([]);
    const events = await db()
      .select()
      .from(s.auditEvents)
      .where(eq(s.auditEvents.userId, a.id));
    expect(events.map((e) => e.action)).toEqual(
      expect.arrayContaining(["connected", "disconnected"]),
    );
  });

  it("approving again updates the same connection instead of adding another", async () => {
    const u = await makeUser();
    await connect(u.id, { scopes: ["goalflow.read"] });
    await connect(u.id);
    const apps = await listConnectedApps(u.id);
    expect(apps).toHaveLength(1);
    expect(apps[0]!.scopes).toEqual(["goalflow.read", "goalflow.propose"]);
  });

  it("the revocation endpoint ends the connection for a refresh token", async () => {
    const u = await makeUser();
    const tokens = (await (await connect(u.id)).res.json()) as TokenResponse;
    const res = await revocationEndpoint(
      form({ token: tokens.refresh_token, client_id: CLIENT_ID }),
    );
    expect(res.status).toBe(200);
    expect(await verifyMcpToken(tokens.access_token)).toBeNull();
    const unknown = await revocationEndpoint(form({ token: "gfr_nothing" }));
    expect(unknown.status).toBe(200);
  });
});
