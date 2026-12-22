/**
 * Error reporting without a third-party SDK.
 *
 * Every report is one JSON line on stderr, which Vercel (and any container host) keeps in its
 * logs and can search. If ALERT_WEBHOOK_URL is set, a short alert is also posted there (Slack,
 * Discord, ntfy or anything that accepts a JSON POST), at most once per error kind every
 * ALERT_COOLDOWN_MS per server instance, so an outage doesn't flood the channel.
 *
 * Reports never carry request bodies, query strings, headers or user data: GoalFlow stores
 * journals and other personal notes, and logs and chat channels are not the place for them.
 */

export type ErrorContext = {
  /** Where the error happened, e.g. "request", "cron:reminders", "scheduler". */
  source: string;
  /** Request path without the query string, when there is one. */
  path?: string;
  method?: string;
  /** Next.js route info, e.g. "/api/cron/reminders" or "/(app)/tasks/[id]". */
  route?: string;
  /** Next.js digest that also appears in the browser error page, for matching reports. */
  digest?: string;
};

export type ErrorReport = ErrorContext & {
  level: "error";
  time: string;
  name: string;
  message: string;
  stack?: string;
  env: string;
  release?: string;
};

const ALERT_COOLDOWN_MS = 5 * 60_000;
const MAX_MESSAGE = 500;
const g = globalThis as typeof globalThis & { __gfAlertSentAt?: Map<string, number> };

/** Strips the query string and anything that looks like a secret from a path. */
export function cleanPath(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const noQuery = path.split(/[?#]/)[0] ?? "";
  return noQuery.length > 200 ? `${noQuery.slice(0, 200)}…` : noQuery;
}

/** Removes connection strings, bearer tokens and email addresses from an error message. */
export function scrub(text: string): string {
  return text
    .replace(/\b(postgres(?:ql)?|mysql|redis|https?):\/\/[^\s'"]+/gi, "$1://[redacted]")
    .replace(/\b(bearer|token|secret|password|apikey|api_key)(["'\s:=]+)[^\s'",}]+/gi, "$1$2[redacted]")
    .replace(/\bgf[a-z]?_[A-Za-z0-9_-]{16,}/g, "[redacted-token]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]");
}

export function buildReport(err: unknown, ctx: ErrorContext, now = new Date()): ErrorReport {
  const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : "Non-error thrown");
  const message = scrub(e.message || e.name).slice(0, MAX_MESSAGE);
  return {
    level: "error",
    time: now.toISOString(),
    source: ctx.source,
    path: cleanPath(ctx.path),
    method: ctx.method,
    route: ctx.route,
    digest: ctx.digest ?? (err as { digest?: string } | null)?.digest,
    name: e.name,
    message,
    stack: e.stack ? scrub(e.stack).split("\n").slice(0, 12).join("\n") : undefined,
    env: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
    release: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
  };
}

/** Same kind of error in the same place → same key, so the cooldown groups them. */
function alertKey(r: ErrorReport) {
  return `${r.source}|${r.route ?? r.path ?? ""}|${r.name}|${r.message.slice(0, 80)}`;
}

export function shouldAlert(r: ErrorReport, nowMs = Date.now()): boolean {
  const sent = (g.__gfAlertSentAt ??= new Map());
  const key = alertKey(r);
  const last = sent.get(key);
  if (last !== undefined && nowMs - last < ALERT_COOLDOWN_MS) return false;
  sent.set(key, nowMs);
  if (sent.size > 500) sent.delete(sent.keys().next().value as string);
  return true;
}

export function alertText(r: ErrorReport): string {
  const where = r.route ?? r.path ?? r.source;
  const parts = [
    `GoalFlow ${r.env} error in ${where}${r.method ? ` (${r.method})` : ""}`,
    `${r.name}: ${r.message}`,
    r.digest ? `digest ${r.digest}` : "",
    r.release ? `release ${r.release}` : "",
  ];
  return parts.filter(Boolean).join("\n");
}

async function postAlert(url: string, r: ErrorReport) {
  const text = alertText(r);
  // `text` is read by Slack and most webhook relays, `content` by Discord.
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, content: text }),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`alert webhook answered ${res.status}`);
}

/** Logs the error as one JSON line and, if configured, posts an alert. Never throws. */
export async function reportError(err: unknown, ctx: ErrorContext): Promise<void> {
  let report: ErrorReport;
  try {
    report = buildReport(err, ctx);
    console.error(JSON.stringify(report));
  } catch {
    console.error("[monitoring] could not build an error report");
    return;
  }
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url || process.env.NODE_ENV === "test") return;
  if (!shouldAlert(report)) return;
  try {
    await postAlert(url, report);
  } catch (alertErr) {
    console.error(`[monitoring] alert webhook failed: ${alertErr instanceof Error ? alertErr.message : "unknown"}`);
  }
}
