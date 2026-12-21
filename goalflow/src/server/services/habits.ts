import { and, asc, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { consistency, dayState, dueToday, streaks, weekProgress, type HabitRule } from "@/lib/domain/habits";
import { addDays } from "@/lib/domain/periods";
import type { HabitInput } from "@/lib/validation/habit";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { audit } from "./audit";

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

export async function createHabit(userId: string, input: HabitInput) {
  await assertGoal(userId, input.goalId);
  return db().transaction(async (tx) => {
    const [h] = await tx.insert(s.habits).values({ userId, ...input }).returning();
    await audit(tx, userId, "habit", h!.id, "created", { title: h!.title });
    return h!;
  });
}

export async function updateHabit(userId: string, id: string, input: HabitInput) {
  await assertGoal(userId, input.goalId);
  const [h] = await db()
    .update(s.habits)
    .set(input)
    .where(and(eq(s.habits.id, id), eq(s.habits.userId, userId)))
    .returning();
  if (!h) throw new HabitError("Habit not found.");
  return h;
}

/** Archived habits keep their history but leave the daily list. */
export async function setHabitArchived(userId: string, id: string, archived: boolean) {
  const [h] = await db()
    .update(s.habits)
    .set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(s.habits.id, id), eq(s.habits.userId, userId)))
    .returning();
  if (!h) throw new HabitError("Habit not found.");
  return h;
}

export async function deleteHabit(userId: string, id: string) {
  await db().transaction(async (tx) => {
    const [h] = await tx.delete(s.habits).where(and(eq(s.habits.id, id), eq(s.habits.userId, userId))).returning();
    if (h) await audit(tx, userId, "habit", id, "deleted", { title: h.title });
  });
}

/**
 * Mark a habit done (or not) on a local date. Future dates and dates before the habit started
 * are refused; repeating the same call is harmless.
 */
export async function setCheckin(userId: string, habitId: string, date: string, done: boolean, today: string, ex: Executor = db()) {
  const [h] = await ex.select().from(s.habits).where(and(eq(s.habits.id, habitId), eq(s.habits.userId, userId)));
  if (!h) throw new HabitError("Habit not found.");
  if (date > today) throw new HabitError("You can't check in a day that hasn't happened yet.");
  if (date < h.startDate) throw new HabitError("That day is before the habit started. Change its start date to log earlier days.");
  if (done) await ex.insert(s.habitCheckins).values({ userId, habitId, date }).onConflictDoNothing();
  else await ex.delete(s.habitCheckins).where(and(eq(s.habitCheckins.habitId, habitId), eq(s.habitCheckins.userId, userId), eq(s.habitCheckins.date, date)));
}

export type HabitSummary = Awaited<ReturnType<typeof listHabits>>[number];

/** Habits with their streaks, this week's progress, recent days and 30-day consistency. */
export async function listHabits(userId: string, today: string, weekStartsOn = 1, opts: { archived?: boolean } = {}) {
  const habits = await db()
    .select({ habit: s.habits, goalTitle: s.goals.title })
    .from(s.habits)
    .leftJoin(s.goals, eq(s.goals.id, s.habits.goalId))
    .where(and(eq(s.habits.userId, userId), opts.archived ? isNotNull(s.habits.archivedAt) : isNull(s.habits.archivedAt)))
    .orderBy(asc(s.habits.sortOrder), asc(s.habits.createdAt));
  const checkins = await loadCheckins(userId, habits.map((h) => h.habit.id));
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  return habits.map(({ habit, goalTitle }) => {
    const done = checkins.get(habit.id) ?? new Set<string>();
    const rule = toRule(habit);
    return {
      habit,
      goalTitle,
      rule,
      done,
      doneToday: done.has(today),
      dueToday: dueToday(rule, done, today, weekStartsOn),
      streak: streaks(rule, done, today, weekStartsOn),
      week: weekProgress(rule, done, today, weekStartsOn),
      last7: last7.map((date) => ({ date, state: dayState(rule, done, date, today) })),
      consistency30: consistency(rule, done, addDays(today, -29), today, today, weekStartsOn),
      total: done.size,
    };
  });
}

/** One habit with every check-in date (for its calendar and history). */
export async function getHabit(userId: string, id: string) {
  const [row] = await db()
    .select({ habit: s.habits, goalTitle: s.goals.title })
    .from(s.habits)
    .leftJoin(s.goals, eq(s.goals.id, s.habits.goalId))
    .where(and(eq(s.habits.id, id), eq(s.habits.userId, userId)));
  if (!row) return null;
  const checkins = await loadCheckins(userId, [id]);
  return { ...row, done: checkins.get(id) ?? new Set<string>() };
}

/** Check-in dates per habit, optionally limited to a date range. */
export async function loadCheckins(userId: string, habitIds: string[], from?: string, to?: string) {
  const out = new Map<string, Set<string>>();
  if (!habitIds.length) return out;
  const rows = await db()
    .select({ habitId: s.habitCheckins.habitId, date: s.habitCheckins.date })
    .from(s.habitCheckins)
    .where(
      and(
        eq(s.habitCheckins.userId, userId),
        inArray(s.habitCheckins.habitId, habitIds),
        from ? gte(s.habitCheckins.date, from) : undefined,
        to ? lte(s.habitCheckins.date, to) : undefined,
      ),
    );
  for (const r of rows) {
    const set = out.get(r.habitId) ?? new Set<string>();
    set.add(r.date);
    out.set(r.habitId, set);
  }
  return out;
}

export function toRule(h: s.Habit): HabitRule {
  return { frequency: h.frequency, daysOfWeek: h.daysOfWeek, timesPerWeek: h.timesPerWeek, startDate: h.startDate };
}
