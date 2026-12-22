import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { get as httpsGet } from "node:https";
import type { LookupFunction } from "node:net";
import { isIP } from "node:net";
import { and, eq, lt, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";

/**
 * Outside apps (OAuth public clients). Two ways for an app to identify itself:
 *  - Client ID Metadata Document (preferred): the client_id is an https URL that serves a JSON
 *    document naming the app and its redirect URIs. GoalFlow fetches it, checks it and caches it.
 *  - Dynamic registration (older clients): the app posts its details to /oauth/register and gets
 *    an opaque client_id back.
 * Either way GoalFlow only ever redirects to a URI that the app's own metadata lists.
 */
export class ClientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClientError";
  }
}

export type ResolvedClient = {
  clientId: string;
  kind: "cimd" | "dcr";
  clientName: string;
  clientUri: string | null;
  redirectUris: string[];
};

const MAX_DOC_BYTES = 64 * 1024;
const FETCH_TIMEOUT_MS = 5_000;
const MIN_CACHE_S = 5 * 60;
const MAX_CACHE_S = 24 * 3600;
const DEFAULT_CACHE_S = 3600;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/* ----------------------------------------------------------------------------------------------
 * Redirect URIs
 * -------------------------------------------------------------------------------------------- */

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export const isLoopbackRedirect = (u: URL) =>
  u.protocol === "http:" && LOOPBACK_HOSTS.has(u.hostname);

/**
 * A redirect URI GoalFlow will send codes to: https, http on the local machine (desktop apps and
 * command-line tools), or an app-specific scheme in reverse-domain form (RFC 8252), e.g. com.example.app:/cb.
 */
export function isAcceptableRedirectUri(value: string): boolean {
  if (value.length > 500) return false;
  const u = parseUrl(value);
  if (!u || u.hash || u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  if (isLoopbackRedirect(u)) return true;
  const scheme = u.protocol.slice(0, -1);
  return (
    /^[a-z][a-z0-9+.-]*\.[a-z0-9+.-]+$/.test(scheme) &&
    !["http", "https"].includes(scheme)
  );
}

/**
 * Exact match, except that a loopback redirect may use any port (RFC 8252 section 7.3): desktop
 * apps pick a free port when they start.
 */
export function redirectUriMatches(
  registered: string[],
  requested: string,
): boolean {
  if (registered.includes(requested)) return true;
  const r = parseUrl(requested);
  if (!r || !isLoopbackRedirect(r)) return false;
  return registered.some((reg) => {
    const g = parseUrl(reg);
    return (
      !!g &&
      isLoopbackRedirect(g) &&
      g.hostname === r.hostname &&
      g.pathname === r.pathname &&
      g.search === r.search
    );
  });
}

/** What to show on the approval page: where the code will be sent. */
export function redirectLabel(uri: string): string {
  const u = parseUrl(uri);
  if (!u) return uri;
  if (u.protocol === "https:" || u.protocol === "http:") return u.hostname;
  return `${u.protocol}//`;
}

/* ----------------------------------------------------------------------------------------------
 * Client ID Metadata Documents
 * -------------------------------------------------------------------------------------------- */

/** A client_id that names a metadata document: https, with a path, and nothing ambiguous in it. */
export function isMetadataClientId(clientId: string): boolean {
  if (!clientId.startsWith("https://") || clientId.length > 500) return false;
  const u = parseUrl(clientId);
  if (!u || u.protocol !== "https:" || u.hash || u.username || u.password)
    return false;
  if (u.pathname === "/" || u.pathname === "") return false;
  // Reject dot segments and anything the URL parser had to rewrite.
  if (u.href !== clientId || /\/\.\.?(\/|$)/.test(clientId)) return false;
  return true;
}

const ClientDocSchema = z.object({
  client_id: z.string(),
  client_name: z.string().trim().min(1).max(100),
  client_uri: z.string().url().max(500).optional(),
  redirect_uris: z.array(z.string()).min(1).max(20),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});

export type FetchedDocument = {
  status: number;
  cacheControl: string | null;
  body: string;
};
type DocumentFetcher = (url: string) => Promise<FetchedDocument>;

function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return (
    v6 === "::" ||
    v6 === "::1" ||
    v6.startsWith("fc") ||
    v6.startsWith("fd") ||
    v6.startsWith("fe8") ||
    v6.startsWith("fe9") ||
    v6.startsWith("fea") ||
    v6.startsWith("feb") ||
    v6.startsWith("ff")
  );
}

/**
 * Resolve a host for the metadata fetch and refuse private addresses. Used as the socket's own
 * lookup, so the address that is checked is the address that is connected to (no DNS rebinding
 * between a check and the request).
 */
export async function publicAddressesFor(
  host: string,
): Promise<{ address: string; family: number }[]> {
  const bare = host.replace(/^\[|\]$/g, "");
  const found = isIP(bare)
    ? [{ address: bare, family: isIP(bare) }]
    : await lookup(bare, { all: true, verbatim: true });
  if (found.length === 0 || found.some((a) => isPrivateAddress(a.address))) {
    throw new ClientError("The app's address points to a private network.");
  }
  return found;
}

const pinnedLookup: LookupFunction = (hostname, options, callback) => {
  publicAddressesFor(hostname).then(
    (addrs) => {
      if ((options as { all?: boolean }).all)
        (
          callback as (
            e: null,
            a: { address: string; family: number }[],
          ) => void
        )(null, addrs);
      else callback(null, addrs[0]!.address, addrs[0]!.family);
    },
    (err: Error) =>
      callback(
        Object.assign(err, { code: "EPRIVATE" }) as NodeJS.ErrnoException,
        "",
        0,
      ),
  );
};

/**
 * Fetch a metadata document without letting the URL point GoalFlow at its own network: every
 * address the host resolves to must be public, redirects are not followed, and size and time are capped.
 */
const defaultFetcher: DocumentFetcher = async (url) => {
  await publicAddressesFor(new URL(url).hostname); // fail fast with a clear message
  return new Promise<FetchedDocument>((resolve, reject) => {
    const req = httpsGet(
      url,
      {
        lookup: pinnedLookup,
        headers: { accept: "application/json" },
        timeout: FETCH_TIMEOUT_MS,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_DOC_BYTES) {
            req.destroy(
              new ClientError("The app's metadata document is too large."),
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const cc = res.headers["cache-control"];
          resolve({
            status: res.statusCode ?? 0,
            cacheControl: typeof cc === "string" ? cc : null,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (err) =>
      reject(
        err.message.includes("private network")
          ? new ClientError(err.message)
          : err,
      ),
    );
  });
};

let fetcher: DocumentFetcher = defaultFetcher;
/** Tests replace the network fetch with a stub. */
export function setClientDocumentFetcherForTesting(f: DocumentFetcher | null) {
  fetcher = f ?? defaultFetcher;
}

function cacheSeconds(cacheControl: string | null): number {
  const m = cacheControl?.match(/max-age=(\d+)/i);
  const v = m ? Number(m[1]) : DEFAULT_CACHE_S;
  return Math.min(MAX_CACHE_S, Math.max(MIN_CACHE_S, v));
}

async function fetchClientDocument(
  clientId: string,
  now: Date,
): Promise<ResolvedClient> {
  let doc: FetchedDocument;
  try {
    doc = await fetcher(clientId);
  } catch (err) {
    if (err instanceof ClientError) throw err;
    throw new ClientError(
      "GoalFlow could not load the app's metadata document.",
    );
  }
  if (doc.status !== 200)
    throw new ClientError(
      `The app's metadata document returned HTTP ${doc.status}.`,
    );
  let json: unknown;
  try {
    json = JSON.parse(doc.body);
  } catch {
    throw new ClientError("The app's metadata document is not valid JSON.");
  }
  const parsed = ClientDocSchema.safeParse(json);
  if (!parsed.success)
    throw new ClientError(
      "The app's metadata document is missing required fields.",
    );
  const d = parsed.data;
  if (d.client_id !== clientId)
    throw new ClientError(
      "The app's metadata document names a different client_id.",
    );
  if (d.token_endpoint_auth_method && d.token_endpoint_auth_method !== "none") {
    throw new ClientError(
      "GoalFlow only supports apps that sign in without a client secret.",
    );
  }
  if (d.response_types && !d.response_types.includes("code"))
    throw new ClientError("The app does not use the authorization code flow.");
  if (!d.redirect_uris.every(isAcceptableRedirectUri))
    throw new ClientError(
      "The app lists a redirect URI GoalFlow does not accept.",
    );

  const row = {
    clientId,
    kind: "cimd" as const,
    clientName: d.client_name,
    clientUri: d.client_uri ?? null,
    redirectUris: d.redirect_uris,
    refreshAfter: new Date(
      now.getTime() + cacheSeconds(doc.cacheControl) * 1000,
    ),
    updatedAt: now,
  };
  await db()
    .insert(s.oauthClients)
    .values(row)
    .onConflictDoUpdate({
      target: s.oauthClients.clientId,
      set: {
        clientName: row.clientName,
        clientUri: row.clientUri,
        redirectUris: row.redirectUris,
        refreshAfter: row.refreshAfter,
        updatedAt: now,
      },
    });
  return {
    clientId,
    kind: "cimd",
    clientName: row.clientName,
    clientUri: row.clientUri,
    redirectUris: row.redirectUris,
  };
}

/** Look up an app by client_id, fetching its metadata document when the cached copy is stale. */
export async function resolveClient(
  clientId: string,
  now = new Date(),
): Promise<ResolvedClient> {
  if (!clientId || clientId.length > 500) throw new ClientError("Unknown app.");
  const [row] = await db()
    .select()
    .from(s.oauthClients)
    .where(eq(s.oauthClients.clientId, clientId));
  if (clientId.startsWith("https://")) {
    if (!isMetadataClientId(clientId))
      throw new ClientError(
        "The app's client_id is not a valid metadata document URL.",
      );
    if (
      row &&
      row.kind === "cimd" &&
      row.refreshAfter &&
      row.refreshAfter > now
    ) {
      return {
        clientId,
        kind: "cimd",
        clientName: row.clientName,
        clientUri: row.clientUri,
        redirectUris: row.redirectUris,
      };
    }
    return fetchClientDocument(clientId, now);
  }
  if (!row || row.kind !== "dcr")
    throw new ClientError("Unknown app. Ask the app to register again.");
  return {
    clientId,
    kind: "dcr",
    clientName: row.clientName,
    clientUri: row.clientUri,
    redirectUris: row.redirectUris,
  };
}

/** The display name of an app, from the cache only (used where nothing must be fetched). */
export async function cachedClientName(
  clientId: string,
): Promise<string | null> {
  const [row] = await db()
    .select({ name: s.oauthClients.clientName })
    .from(s.oauthClients)
    .where(eq(s.oauthClients.clientId, clientId));
  return row?.name ?? null;
}

/* ----------------------------------------------------------------------------------------------
 * Dynamic client registration (RFC 7591), kept for apps that do not support metadata documents
 * -------------------------------------------------------------------------------------------- */

export const RegistrationSchema = z.object({
  redirect_uris: z.array(z.string()).min(1).max(20),
  client_name: z.string().trim().min(1).max(100).optional(),
  client_uri: z.string().url().max(500).optional(),
  token_endpoint_auth_method: z.string().optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  scope: z.string().max(200).optional(),
});

export class RegistrationError extends Error {
  constructor(
    public readonly code: "invalid_redirect_uri" | "invalid_client_metadata",
    message: string,
  ) {
    super(message);
  }
}

export async function registerClient(input: unknown, now = new Date()) {
  const parsed = RegistrationSchema.safeParse(input);
  if (!parsed.success)
    throw new RegistrationError(
      "invalid_client_metadata",
      "redirect_uris is required; client_name must be at most 100 characters.",
    );
  const d = parsed.data;
  if (!d.redirect_uris.every(isAcceptableRedirectUri)) {
    throw new RegistrationError(
      "invalid_redirect_uri",
      "Redirect URIs must use https, a loopback http address, or an app-specific scheme.",
    );
  }
  if (
    d.grant_types &&
    d.grant_types.some(
      (g) => g !== "authorization_code" && g !== "refresh_token",
    )
  ) {
    throw new RegistrationError(
      "invalid_client_metadata",
      "Only the authorization_code and refresh_token grants are supported.",
    );
  }
  if (d.response_types && d.response_types.some((r) => r !== "code")) {
    throw new RegistrationError(
      "invalid_client_metadata",
      "Only the code response type is supported.",
    );
  }
  const clientId = `gfc_${randomBytes(18).toString("base64url")}`;
  const clientName = d.client_name ?? "Unnamed app";
  await db()
    .insert(s.oauthClients)
    .values({
      clientId,
      kind: "dcr",
      clientName,
      clientUri: d.client_uri ?? null,
      redirectUris: d.redirect_uris,
      createdAt: now,
      updatedAt: now,
    });
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(now.getTime() / 1000),
    client_name: clientName,
    ...(d.client_uri ? { client_uri: d.client_uri } : {}),
    redirect_uris: d.redirect_uris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

/** Housekeeping: registered apps that nobody connected within a week are dropped. */
export async function purgeUnusedClients(now = new Date()) {
  const cutoff = new Date(now.getTime() - 7 * 86_400_000);
  await db()
    .delete(s.oauthClients)
    .where(
      and(
        eq(s.oauthClients.kind, "dcr"),
        lt(s.oauthClients.createdAt, cutoff),
        notExists(
          db()
            .select({ x: sql`1` })
            .from(s.oauthGrants)
            .where(eq(s.oauthGrants.clientId, s.oauthClients.clientId)),
        ),
      ),
    );
}
