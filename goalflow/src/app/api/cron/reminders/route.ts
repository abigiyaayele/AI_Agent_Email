import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { reportError } from "@/server/monitoring/report";
import { purgeOAuth } from "@/server/oauth/service";
import { purgeMcpTokens } from "@/server/services/mcp-tokens";
import { runCollabJobs } from "@/server/services/goal-progress";
import { processDueReminders } from "@/server/services/reminders";

export const dynamic = "force-dynamic";

function authorized(req: NextRequest) {
  const secret = env().CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** For an external scheduler (Vercel Cron, GitHub Actions, crontab + curl). Requires CRON_SECRET. */
async function handle(req: NextRequest) {
  if (!env().CRON_SECRET) return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 503 });
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const created = await processDueReminders({ limit: 500 });
    await purgeMcpTokens();
    await purgeOAuth();
    // Shared goals: held-back pushes, daily summaries and the daily progress snapshot.
    const collab = await runCollabJobs();
    return NextResponse.json({ ok: true, fired: created.length, collab });
  } catch (err) {
    await reportError(err, { source: "cron:reminders", route: "/api/cron/reminders" });
    return NextResponse.json({ ok: false, error: "Reminder dispatch failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
