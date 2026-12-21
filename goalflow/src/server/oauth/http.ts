import { rateLimit } from "@/server/auth/rate-limit";
import {
  authorizationServerMetadata,
  corsPreflight,
  oauthJson,
  protectedResourceMetadata,
} from "./config";
import { RegistrationError, registerClient } from "./clients";
import {
  exchangeAuthorizationCode,
  OAuthFlowError,
  refreshAccessToken,
  revokeToken,
} from "./service";

/** Route handlers for the OAuth endpoints. Kept here so they can be tested without Next. */

export const requestIp = (req: Request) =>
  req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
  req.headers.get("x-real-ip") ||
  "local";

const tooMany = () =>
  oauthJson(
    {
      error: "slow_down",
      error_description: "Too many requests. Try again later.",
    },
    429,
    { "retry-after": "60" },
  );

export const metadataPreflight = () => corsPreflight("GET, OPTIONS");
export const tokenPreflight = () => corsPreflight("POST, OPTIONS");

/** Cached briefly so discovery stays fast; the content only changes with APP_URL. */
const publicJson = (body: unknown) =>
  oauthJson(body, 200, { "cache-control": "public, max-age=300" });
export const protectedResourceMetadataResponse = () =>
  publicJson(protectedResourceMetadata());
export const authorizationServerMetadataResponse = () =>
  publicJson(authorizationServerMetadata());

async function readForm(req: Request): Promise<URLSearchParams | null> {
  const type = req.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/x-www-form-urlencoded"))
    return null;
  const text = await req.text();
  if (text.length > 16_384) return null;
  return new URLSearchParams(text);
}

function oauthError(err: unknown) {
  if (err instanceof OAuthFlowError) {
    const status = err.code === "invalid_client" ? 401 : 400;
    return oauthJson(
      { error: err.code, error_description: err.message },
      status,
    );
  }
  throw err;
}

/** POST /oauth/token: authorization_code and refresh_token grants, public clients with PKCE. */
export async function tokenEndpoint(req: Request): Promise<Response> {
  if (!(await rateLimit(`oauth:token:${requestIp(req)}`, 60, 60)))
    return tooMany();
  const form = await readForm(req);
  if (!form)
    return oauthJson(
      {
        error: "invalid_request",
        error_description:
          "Send the request as application/x-www-form-urlencoded.",
      },
      400,
    );
  if (form.get("client_secret")) {
    return oauthJson(
      {
        error: "invalid_client",
        error_description: "GoalFlow apps sign in without a client secret.",
      },
      401,
    );
  }
  const grant = form.get("grant_type");
  try {
    if (grant === "authorization_code") {
      return oauthJson(
        await exchangeAuthorizationCode({
          code: form.get("code"),
          code_verifier: form.get("code_verifier"),
          redirect_uri: form.get("redirect_uri"),
          client_id: form.get("client_id"),
          resource: form.get("resource"),
        }),
      );
    }
    if (grant === "refresh_token") {
      return oauthJson(
        await refreshAccessToken({
          refresh_token: form.get("refresh_token"),
          client_id: form.get("client_id"),
          scope: form.get("scope"),
          resource: form.get("resource"),
        }),
      );
    }
    return oauthJson(
      {
        error: "unsupported_grant_type",
        error_description: "Use authorization_code or refresh_token.",
      },
      400,
    );
  } catch (err) {
    return oauthError(err);
  }
}

/** POST /oauth/register: dynamic client registration for apps without a metadata document. */
export async function registrationEndpoint(req: Request): Promise<Response> {
  if (!(await rateLimit(`oauth:register:${requestIp(req)}`, 20, 3600)))
    return tooMany();
  let body: unknown;
  try {
    const text = await req.text();
    if (text.length > 16_384) throw new Error("too large");
    body = JSON.parse(text);
  } catch {
    return oauthJson(
      {
        error: "invalid_client_metadata",
        error_description: "Send the client metadata as JSON.",
      },
      400,
    );
  }
  try {
    return oauthJson(await registerClient(body), 201);
  } catch (err) {
    if (err instanceof RegistrationError)
      return oauthJson(
        { error: err.code, error_description: err.message },
        400,
      );
    throw err;
  }
}

/** POST /oauth/revoke (RFC 7009): always 200, whether or not the token existed. */
export async function revocationEndpoint(req: Request): Promise<Response> {
  if (!(await rateLimit(`oauth:revoke:${requestIp(req)}`, 60, 60)))
    return tooMany();
  const form = await readForm(req);
  if (!form)
    return oauthJson(
      {
        error: "invalid_request",
        error_description:
          "Send the request as application/x-www-form-urlencoded.",
      },
      400,
    );
  await revokeToken(form.get("token"), form.get("client_id"));
  return new Response(null, {
    status: 200,
    headers: {
      "cache-control": "no-store",
      "access-control-allow-origin": "*",
    },
  });
}
