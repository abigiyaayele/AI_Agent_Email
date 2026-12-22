import { NextResponse } from "next/server";
import { runHealthChecks } from "@/server/monitoring/health";

export const dynamic = "force-dynamic";

/**
 * Public health check for uptime monitors. 200 when every check passes, 503 otherwise.
 * `?check=database` limits it to the database (a liveness probe that ignores reminders).
 */
export async function GET(req: Request) {
  const onlyDatabase = new URL(req.url).searchParams.get("check") === "database";
  const report = await runHealthChecks();
  const ok = onlyDatabase ? report.checks.database === "ok" : report.ok;
  // Keep `database` at the top level: existing monitors read it.
  return NextResponse.json(
    { ok, database: report.checks.database === "ok" ? "up" : "down", checks: report.checks },
    { status: ok ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
