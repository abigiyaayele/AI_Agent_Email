import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, localToInstant } from "@/lib/domain/periods";
import { HabitSchema } from "@/lib/validation/habit";
import { TaskSchema } from "@/lib/validation/task";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { exportUserData, getPreferences } from "@/server/services/account";
import { createHabit, deleteHabit, getHabit, HabitError, listHabits, setCheckin, setHabitArchived, updateHabit } from "@/server/services/habits";
import { progressOverview } from "@/server/services/progress";
import { createTask, setTaskStatus } from "@/server/services/tasks";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const TODAY = "2026-12-16"; // Wednesday
const habit = (over: Record<string, unknown> = {}) => HabitSchema.parse({ title: "Read", frequency: "daily", startDate: "2026-12-01", ...over });

describe("habits", () => {
  it("checks in idempotently, computes streaks and refuses future or pre-start days", async () => {
    const u = await makeUser();
    const h = await createHabit(u.id, habit());
    for (const d of ["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-15"]) await setCheckin(u.id, h.id, d, true, TODAY);
    let [row] = await listHabits(u.id, TODAY);
    expect(row).toMatchObject({ doneToday: false, dueToday: true, total: 3, streak: { current: 3, atRisk: true } });
    expect(row!.last7.map((d) => d.state)).toEqual(["missed", "missed", "missed", "done", "done", "done", "pending"]);

    await setCheckin(u.id, h.id, TODAY, true, TODAY);
    [row] = await listHabits(u.id, TODAY);
    expect(row).toMatchObject({ doneToday: true, dueToday: false, streak: { current: 4, atRisk: false } });

    await setCheckin(u.id, h.id, "2026-12-14", false, TODAY);
    [row] = await listHabits(u.id, TODAY);
    expect(row!.streak).toMatchObject({ current: 2, longest: 2 });

    await expect(setCheckin(u.id, h.id, "2026-12-17", true, TODAY)).rejects.toBeInstanceOf(HabitError);
    await expect(setCheckin(u.id, h.id, "2026-11-30", true, TODAY)).rejects.toBeInstanceOf(HabitError);
  });

  it("archives, edits and deletes habits with their history", async () => {
    const u = await makeUser();
    const h = await createHabit(u.id, habit());
    await setCheckin(u.id, h.id, "2026-12-15", true, TODAY);
    await setHabitArchived(u.id, h.id, true);
    expect(await listHabits(u.id, TODAY)).toHaveLength(0);
    expect(await listHabits(u.id, TODAY, 1, { archived: true })).toHaveLength(1);
    await updateHabit(u.id, h.id, habit({ title: "Read daily", frequency: "weekly", timesPerWeek: "4" }));
    const got = await getHabit(u.id, h.id, TODAY);
    expect(got?.habit).toMatchObject({ title: "Read daily", frequency: "weekly", timesPerWeek: 4 });
    expect([...got!.done]).toEqual(["2026-12-15"]);
    await deleteHabit(u.id, h.id);
    expect(await getHabit(u.id, h.id, TODAY)).toBeNull();
    expect(await db().select().from(s.habitCheckins)).toHaveLength(0);
  });

  it("keeps users apart", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const h = await createHabit(a.id, habit());
    await expect(setCheckin(b.id, h.id, TODAY, true, TODAY)).rejects.toBeInstanceOf(HabitError);
    await expect(updateHabit(b.id, h.id, habit({ title: "Mine now" }))).rejects.toBeInstanceOf(HabitError);
    await deleteHabit(b.id, h.id);
    expect(await getHabit(a.id, h.id, TODAY)).not.toBeNull();
    expect(await getHabit(b.id, h.id, TODAY)).toBeNull();
    const goal = await db().insert(s.goals).values({ userId: b.id, level: "year", title: "B's goal", startDate: "2026-01-01", targetDate: "2026-12-31" }).returning();
    await expect(createHabit(a.id, habit({ goalId: goal[0]!.id }))).rejects.toBeInstanceOf(HabitError);
    // The database refuses a check-in that points at another user's habit.
    await expect(db().insert(s.habitCheckins).values({ userId: b.id, habitId: h.id, date: TODAY })).rejects.toThrow();
    await expect(db().execute(sql`insert into habits (user_id, title, start_date, times_per_week) values (${a.id}, 'x', '2026-12-01', 9)`)).rejects.toThrow();
    const exported = await exportUserData(a.id);
    expect(exported.habits).toHaveLength(1);
    expect((await exportUserData(b.id)).habits).toHaveLength(0);
  });
});

describe("progress overview", () => {
  it("counts today's completion, totals, weeks, months and trends in the user's time zone", async () => {
    const u = await makeUser("America/New_York");
    const prefs = (await getPreferences(u.id))!;
    const mk = async (date: string, time: string, title: string) => createTask(u.id, prefs, TaskSchema.parse({ title, scheduledStart: `${date}T${time}`, durationMinutes: "30", allowOverlap: "on" }));
    const a = await mk(TODAY, "09:00", "A");
    await mk(TODAY, "23:30", "Late, still today in New York");
    const c = await mk(addDays(TODAY, -1), "10:00", "Yesterday");
    await mk(addDays(TODAY, -1), "11:00", "Deferred");
    await setTaskStatus(u.id, prefs, a.id, "done");
    await setTaskStatus(u.id, prefs, c.id, "done");
    await db().update(s.tasks).set({ completedAt: localToInstant(TODAY, "09:30", prefs.timezone) }).where(sql`${s.tasks.id} = ${a.id}`);
    await db().update(s.tasks).set({ completedAt: localToInstant(addDays(TODAY, -1), "10:30", prefs.timezone) }).where(sql`${s.tasks.id} = ${c.id}`);
    await db().update(s.tasks).set({ status: "deferred" }).where(sql`${s.tasks.title} = 'Deferred'`);

    const p = await progressOverview(u.id, prefs, TODAY, 30, localToInstant(TODAY, "12:00", prefs.timezone));
    expect(p.today).toMatchObject({ planned: 2, done: 1, pending: 1, pct: 50, completed: 1 });
    expect(p.todayTasks.map((t) => t.title)).toEqual(["Late, still today in New York", "A"]);
    expect(p.totals).toMatchObject({ done: 2, open: 1, overdue: 0 });
    expect(p.week).toMatchObject({ start: "2026-12-14", planned: 3, done: 2, completed: 2 });
    expect(p.weeks).toHaveLength(12);
    expect(p.months.at(-1)).toMatchObject({ start: "2026-12-01", completed: 2 });
    expect(p.trend).toHaveLength(60);
    expect(p.trend.at(-1)!.date).toBe(TODAY);
  });
});
