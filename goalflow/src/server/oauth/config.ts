import { MCP_SCOPES } from "@/lib/constants";
import { env } from "@/lib/env";

/**
 * Where GoalFlow's sign-in for outside apps lives. GoalFlow is both the authorization server
 * (it signs people in and asks for consent) and the protected resource (/api/mcp).
 */
export const issuer = () => env().APP_URL.replace(/\/+$/, "");
/** The MCP server's URL. Tokens are bound to exactly this resource (RFC 8707). */
export const mcpResource = () => `${issuer()}/api/mcp`;
/** RFC 9728: the metadata URL is the resource's path appended to the well-known prefix. */
export const protectedResourceMetadataUrl = () =>
  `${issuer()}/.well-known/oauth-protected-resource/api/mcp`;

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 3600;
export const CODE_TTL_SECONDS = 120;

/** Asked for by some clients to get a refresh token. GoalFlow always issues one, so it is accepted and dropped. */
export const OFFLINE_ACCESS = "offline_access";

export function protectedResourceMetadata() {
  return {
    resource: mcpResource(),
    authorization_servers: [issuer()],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: "GoalFlow",
    resource_documentation: `${issuer()}/settings#connected-apps`,
  };
}

export function authorizationServerMetadata() {
  const base = issuer();
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    scopes_supported: [...MCP_SCOPES, OFFLINE_ACCESS],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${base}/settings#connected-apps`,
  };
}

/** JSON response for the OAuth endpoints: never cached, readable from browser-based clients. */
export function oauthJson(
  body: unknown,
  status = 200,
  extra: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      pragma: "no-cache",
      "access-control-allow-origin": "*",
      ...extra,
    },
  });
}

export function corsPreflight(methods: string) {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": methods,
      "access-control-allow-headers":
        "content-type, authorization, mcp-protocol-version",
      "access-control-max-age": "86400",
    },
  });
}
