import { sql } from "drizzle-orm";
import journal from "../../../drizzle/meta/_journal.json";
import { db } from "@/server/db/client";

/**
 * Checks behind /api/health. Each one answers "is a person affected right now?":
 *
 * - database: the app can reach Postgres.
 * - migrations: the database has every migration this build ships (a deploy that forgot
 *   `npm run db:migrate` fails here instead of in the middle of someone's request).
 * - reminders: nothing has been due for more than REMINDER_BACKLOG_MINUTES without being sent,
 *   which means the cron or worker that dispatches reminders has stopped.
 *
 * The answer carries only check names and states, never counts of users or their data.
 */

export const REMINDER_BACKLOG_MINUTES = 20;

export type CheckState = "ok" | "fail" | "skipped";
export type HealthReport = {
  ok: boolean;
  checks: { database: CheckState; migrations: CheckState; reminders: CheckState };
};

/** `when` of the newest migration in this build; drizzle stores it as created_at. */
export function latestMigrationWhen(): number {
  return Math.max(...journal.entries.map((e) => e.when));
}

async function checkMigrations(): Promise<CheckState> {
  const res = await db().execute<{ latest: string | null }>(
    sql`select max(created_at)::text as latest from drizzle.__drizzle_migrations`,
  );
  const latest = Number(res.rows[0]?.latest ?? 0);
  return latest >= latestMigrationWhen() ? "ok" : "fail";
}

async function checkReminders(now: Date): Promise<CheckState> {
  const cutoff = new Date(now.getTime() - REMINDER_BACKLOG_MINUTES * 60_000);
  // Same filter as the dispatcher (processDueReminders), so only reminders it would send count.
  const res = await db().execute<{ stuck: boolean }>(sql`
    select exists (
      select 1 from reminders r
      join user_preferences p on p.user_id = r.user_id
      where r.active and r.next_fire_at <= ${cutoff.toISOString()}::timestamptz
    ) as stuck`);
  return res.rows[0]?.stuck ? "fail" : "ok";
}

export async function runHealthChecks(now = new Date()): Promise<HealthReport> {
  const checks: HealthReport["checks"] = { database: "fail", migrations: "skipped", reminders: "skipped" };
  try {
    await db().execute(sql`select 1`);
    checks.database = "ok";
  } catch {
    return { ok: false, checks };
  }
  const [migrations, reminders] = await Promise.allSettled([checkMigrations(), checkReminders(now)]);
  checks.migrations = migrations.status === "fulfilled" ? migrations.value : "fail";
  checks.reminders = reminders.status === "fulfilled" ? reminders.value : "fail";
  return { ok: Object.values(checks).every((c) => c !== "fail"), checks };
}
