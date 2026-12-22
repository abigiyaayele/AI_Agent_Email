import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { GET } from "@/app/api/health/route";
import { latestMigrationWhen, REMINDER_BACKLOG_MINUTES, runHealthChecks } from "@/server/monitoring/health";
import { getPreferences } from "@/server/services/account";
import { createCustomReminder, processDueReminders } from "@/server/services/reminders";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

async function userWithReminderAt(at: Date) {
  const u = await makeUser();
  await db().update(s.reminders).set({ active: false }).where(eq(s.reminders.userId, u.id));
  await createCustomReminder(u.id, (await getPreferences(u.id))!, { title: "Private title", body: "", at, channels: ["in_app"], rule: null });
  return u;
}

describe("health checks", () => {
  it("passes on a migrated database with nothing overdue", async () => {
    const report = await runHealthChecks();
    expect(report).toEqual({ ok: true, checks: { database: "ok", migrations: "ok", reminders: "ok" } });
  });

  it("fails when reminders have been due too long, and recovers once they are sent", async () => {
    const due = new Date("2026-11-02T09:00:00Z");
    await userWithReminderAt(due);
    const soon = new Date(due.getTime() + (REMINDER_BACKLOG_MINUTES - 1) * 60_000);
    const late = new Date(due.getTime() + (REMINDER_BACKLOG_MINUTES + 1) * 60_000);
    expect((await runHealthChecks(soon)).checks.reminders).toBe("ok");
    expect(await runHealthChecks(late)).toMatchObject({ ok: false, checks: { reminders: "fail" } });
    await processDueReminders({ now: late });
    expect((await runHealthChecks(late)).checks.reminders).toBe("ok");
  });

  it("fails when the database is behind this build's migrations", async () => {
    const latest = latestMigrationWhen();
    await db().execute(sql`update drizzle.__drizzle_migrations set created_at = ${latest - 1} where created_at = ${latest}`);
    try {
      expect(await runHealthChecks()).toMatchObject({ ok: false, checks: { migrations: "fail" } });
    } finally {
      await db().execute(sql`update drizzle.__drizzle_migrations set created_at = ${latest} where created_at = ${latest - 1}`);
    }
  });

  it("answers 503 with check states only, and a database-only probe can still pass", async () => {
    await userWithReminderAt(new Date(Date.now() - 2 * 60 * 60_000));
    const res = await GET(new Request("http://localhost/api/health"));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ ok: false, database: "up", checks: { database: "ok", migrations: "ok", reminders: "fail" } });
    expect(JSON.stringify(body)).not.toContain("Private title");
    const probe = await GET(new Request("http://localhost/api/health?check=database"));
    expect(probe.status).toBe(200);
  });
});
