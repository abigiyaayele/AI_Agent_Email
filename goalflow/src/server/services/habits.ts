import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { consistency, dayState, dueToday, goodDays, streaks, weekProgress, type HabitEntries, type HabitMeasureRule, type HabitRule } from "@/lib/domain/habits";
import { addDays } from "@/lib/domain/periods";
import { MAX_HABIT_VALUE, type HabitInput } from "@/lib/validation/habit";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { audit } from "./audit";
import { syncHabitReminder } from "./reminders";

export class HabitError extends Error {
  constructor(
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

async function assertGoal(userId: string, goalId: string | null) {
  if (!goalId) return;
  const [g] = await db().select({ id: s.goals.id }).from(s.goals).where(and(eq(s.goals.id, goalId), eq(s.goals.userId, userId)));
  if (!g) throw new HabitError("Linked goal not found.", "goalId");
}

async function prefsOf(ex: Executor, userId: string) {
  const [p] = await ex.select().from(s.userPreferences).where(eq(s.userPreferences.userId, userId));
  if (!p) throw new HabitError("Preferences missing.");
  return p;
}

export async function createHabit(userId: string, input: HabitInput, now: Date = new Date()) {
  await assertGoal(userId, input.goalId);
  return db().transaction(async (tx) => {
    const [h] = await tx.insert(s.habits).values({ userId, ...input }).returning();
    await syncHabitReminder(tx, userId, h!, await prefsOf(tx, userId), now);
    await audit(tx, userId, "habit", h!.id, "created", { title: h!.title });
    return h!;
  });
}

/**
 * Save changes to a habit. Switching how it is measured (done-or-not vs an amount or time) or
 * whether it is built or quit changes what earlier logs mean, so those changes need `resetLogs`
 * and clear the habit's log history; everything else keeps it.
 */
export async function updateHabit(userId: string, id: string, input: HabitInput, opts: { now?: Date; resetLogs?: boolean } = {}) {
  await assertGoal(userId, input.goalId);
  return db().transaction(async (tx) => {
    const [old] = await tx.select().from(s.habits).where(and(eq(s.habits.id, id), eq(s.habits.userId, userId))).for("update");
    if (!old) throw new HabitError("Habit not found.");
    const reshaped = old.kind !== input.kind || old.measure !== input.measure;
    if (reshaped) {
      const [{ n } = { n: 0 }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(s.habitCheckins)
        .where(and(eq(s.habitCheckins.habitId, id), eq(s.habitCheckins.userId, userId)));
      if (n && !opts.resetLogs)
        throw new HabitError(`Changing how this habit is tracked clears its ${n} logged day${n === 1 ? "" : "s"}. Tick "Clear its history" to go ahead, or make a new habit instead.`, "resetLogs");
      if (n) await tx.delete(s.habitCheckins).where(and(eq(s.habitCheckins.habitId, id), eq(s.habitCheckins.userId, userId)));
    }
    const [h] = await tx.update(s.habits).set(input).where(eq(s.habits.id, id)).returning();
    await syncHabitReminder(tx, userId, h!, await prefsOf(tx, userId), opts.now);
    if (reshaped) await audit(tx, userId, "habit", id, "reshaped", { kind: h!.kind, measure: h!.measure });
    return h!;
  });
}

/** Archived habits keep their history but leave the daily list (and stop reminding). */
export async function setHabitArchived(userId: string, id: string, archived: boolean, now: Date = new Date()) {
  return db().transaction(async (tx) => {
    const [h] = await tx
      .update(s.habits)
      .set({ archivedAt: archived ? now : null })
      .where(and(eq(s.habits.id, id), eq(s.habits.userId, userId)))
      .returning();
    if (!h) throw new HabitError("Habit not found.");
    await syncHabitReminder(tx, userId, h, await prefsOf(tx, userId), now);
    return h;
  });
}

export async function deleteHabit(userId: string, id: string) {
  await db().transaction(async (tx) => {
    const [h] = await tx.delete(s.habits).where(and(eq(s.habits.id, id), eq(s.habits.userId, userId))).returning();
    if (h) await audit(tx, userId, "habit", id, "deleted", { title: h.title });
  });
}

/**
 * What to log for a day:
 * - `{ done }` marks the day good or not. For a check habit you quit, "not good" is a slip. For an
 *   amount or time habit you build, done sets the day to its target and not done clears it.
 * - `{ value }` sets the day's total for amount or time habits (null clears it).
 * - `{ add }` adds to (or, when negative, takes from) the day's total.
 */
export type HabitLog = { done: boolean } | { value: number | null } | { add: number };

/** Log a habit on a local date. Future dates and dates before the habit started are refused; repeating a call is harmless. */
export async function logHabit(userId: string, habitId: string, date: string, log: HabitLog, today: string, ex: Executor = db()) {
  const [h] = await ex.select().from(s.habits).where(and(eq(s.habits.id, habitId), eq(s.habits.userId, userId)));
  if (!h) throw new HabitError("Habit not found.");
  if (date > today) throw new HabitError("You can't log a day that hasn't happened yet.");
  if (date < h.startDate) throw new HabitError("That day is before the habit started. Change its start date to log earlier days.");
  const day = and(eq(s.habitCheckins.habitId, habitId), eq(s.habitCheckins.userId, userId), eq(s.habitCheckins.date, date));
  const clear = () => ex.delete(s.habitCheckins).where(day);
  const put = (value: number | null) =>
    ex.insert(s.habitCheckins).values({ userId, habitId, date, value }).onConflictDoUpdate({ target: [s.habitCheckins.habitId, s.habitCheckins.date], set: { value } });

  if ("done" in log) {
    if (h.measure === "check") {
      // Build: a row means done. Quit: a row means a slip.
      if (log.done === (h.kind === "build")) await ex.insert(s.habitCheckins).values({ userId, habitId, date }).onConflictDoNothing();
      else await clear();
    } else if (h.kind === "build") {
      if (log.done) await put(h.target);
      else await clear();
    } else if (log.done) {
      // A clean day for a limit habit: nothing over the limit. Keep a total that is within it.
      const [row] = await ex.select({ value: s.habitCheckins.value }).from(s.habitCheckins).where(day);
      if (row && (row.value ?? 0) > (h.target ?? 0)) await clear();
    } else {
      throw new HabitError(`Log how much (${h.measure === "duration" ? "minutes" : h.unit || "amount"}) instead.`);
    }
    return;
  }
  if (h.measure === "check") throw new HabitError("This habit is logged as done or not, without an amount.");
  if ("value" in log) {
    if (log.value === null) await clear();
    else await put(log.value);
    return;
  }
  const [row] = await ex.select({ value: s.habitCheckins.value }).from(s.habitCheckins).where(day);
  const total = Math.min(MAX_HABIT_VALUE, Math.max(0, (row?.value ?? 0) + log.add));
  if (total === 0 && h.kind === "build") await clear();
  else await put(Math.round(total * 100) / 100);
}

/** Mark a habit's day good (or not); see logHabit. */
export function setCheckin(userId: string, habitId: string, date: string, done: boolean, today: string, ex: Executor = db()) {
  return logHabit(userId, habitId, date, { done }, today, ex);
}

export type HabitSummary = Awaited<ReturnType<typeof listHabits>>[number];

/** Habits with their streaks, this week's progress, recent days and 30-day consistency. */
export async function listHabits(userId: string, today: string, weekStartsOn = 1, opts: { archived?: boolean } = {}) {
  const which = and(eq(s.habits.userId, userId), opts.archived ? isNotNull(s.habits.archivedAt) : isNull(s.habits.archivedAt));
  // One query: each habit carries its check-ins as a JSON list of [date, value] pairs.
  const rows = await db()
    .select({
      habit: s.habits,
      goalTitle: s.goals.title,
      checkins: sql<[string, number | null][]>`coalesce((select json_agg(json_build_array(c.date, c.value)) from ${s.habitCheckins} c where c.habit_id = ${s.habits.id} and c.user_id = ${userId}), '[]'::json)`,
    })
    .from(s.habits)
    .leftJoin(s.goals, eq(s.goals.id, s.habits.goalId))
    .where(which)
    .orderBy(asc(s.habits.sortOrder), asc(s.habits.createdAt));
  const habits = rows.map(({ habit, goalTitle }) => ({ habit, goalTitle }));
  const logs = new Map<string, HabitEntries>(rows.map((r) => [r.habit.id, new Map(r.checkins)]));
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  return habits.map(({ habit, goalTitle }) => {
    const entries = logs.get(habit.id) ?? new Map();
    const rule = toRule(habit);
    const done = goodDays(rule, entries, today);
    const quit = habit.kind === "quit";
    return {
      habit,
      goalTitle,
      rule,
      done,
      entries,
      /** Today's total for amount/time habits (0 when nothing is logged). */
      todayValue: entries.get(today) ?? (habit.measure === "check" ? null : 0),
      /** For habits to quit: a slip (or going over the limit) is logged today. */
      slippedToday: quit && today >= habit.startDate && !done.has(today) && entries.has(today),
      doneToday: done.has(today),
      // Nothing is "due" for a habit to quit: avoiding it is the whole job.
      dueToday: quit ? false : dueToday(rule, done, today, weekStartsOn),
      streak: streaks(rule, done, today, weekStartsOn),
      week: weekProgress(rule, done, today, weekStartsOn),
      last7: last7.map((date) => ({ date, state: dayState(rule, done, date, today), value: entries.get(date) ?? null })),
      consistency30: consistency(rule, done, addDays(today, -29), today, today, weekStartsOn),
      /** Good days logged: check-ins for habits you build, clean days for habits you quit. */
      total: done.size,
      /** For amount/time habits: the total logged over the last 30 days. */
      sum30: habit.measure === "check" ? null : [...entries].reduce((n, [d, v]) => (d > addDays(today, -30) && d <= today ? n + (v ?? 0) : n), 0),
    };
  });
}

/** One habit with every log (for its calendar and history); `done` is the set of good days up to `today`. */
export async function getHabit(userId: string, id: string, today: string) {
  const [row] = await db()
    .select({ habit: s.habits, goalTitle: s.goals.title })
    .from(s.habits)
    .leftJoin(s.goals, eq(s.goals.id, s.habits.goalId))
    .where(and(eq(s.habits.id, id), eq(s.habits.userId, userId)));
  if (!row) return null;
  const entries = (await loadEntries(userId, [id])).get(id) ?? (new Map() as HabitEntries);
  return { ...row, entries, done: goodDays(toRule(row.habit), entries, today) };
}

/** Logs per habit (date → the day's value, null for check habits), optionally limited to a date range. */
export async function loadEntries(userId: string, habitIds: string[], from?: string, to?: string) {
  if (!habitIds.length) return new Map<string, HabitEntries>();
  const rows = await db()
    .select({ habitId: s.habitCheckins.habitId, date: s.habitCheckins.date, value: s.habitCheckins.value })
    .from(s.habitCheckins)
    .where(
      and(
        eq(s.habitCheckins.userId, userId),
        inArray(s.habitCheckins.habitId, habitIds),
        from ? gte(s.habitCheckins.date, from) : undefined,
        to ? lte(s.habitCheckins.date, to) : undefined,
      ),
    );
  return groupEntries(rows);
}

function groupEntries(rows: { habitId: string; date: string; value: number | null }[]) {
  const out = new Map<string, HabitEntries>();
  for (const r of rows) {
    const map = out.get(r.habitId) ?? new Map<string, number | null>();
    map.set(r.date, r.value);
    out.set(r.habitId, map);
  }
  return out;
}

export function toRule(h: s.Habit): HabitRule & HabitMeasureRule {
  return { frequency: h.frequency, daysOfWeek: h.daysOfWeek, timesPerWeek: h.timesPerWeek, startDate: h.startDate, kind: h.kind, measure: h.measure, target: h.target };
}
