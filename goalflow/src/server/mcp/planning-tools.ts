import { and, eq, inArray, isNotNull, lt, gte, or } from "drizzle-orm";
import { z } from "zod";
import { PRIORITY_RANK, type TaskStatus } from "@/lib/constants";
import { addDays, dayBounds, eachDate, formatInstant, instantToLocal, localToInstant, todayIn } from "@/lib/domain/periods";
import { commitmentsOn, dailyCapacityMinutes, findFreeSlot, overlaps, plannedMinutes, proposeRebalance, workloadByDay, type Interval } from "@/lib/domain/scheduling";
import { isoDate } from "@/lib/validation/common";
import { MAX_HABIT_VALUE } from "@/lib/validation/habit";
import { entryMet, formatHabitValue } from "@/lib/domain/habits";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { createSuggestion, type ScheduleMove } from "@/server/services/suggestions";
import { materializeRecurring, toLoadTask } from "@/server/services/tasks";
import { assertProposalRoom, ToolInputError, type ToolContext } from "./tools";

/**
 * Planner and coach tools. Like propose_tasks, each one only saves a pending suggestion; tasks move
 * and habits are checked in only when the person accepts it in GoalFlow.
 */
const OPEN: TaskStatus[] = ["todo", "in_progress", "blocked"];
const MAX_AHEAD_DAYS = 60;
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const DayPlanInput = z.object({
  date: isoDate.optional().describe("Local date to plan, YYYY-MM-DD. Defaults to today."),
  blocks: z
    .array(z.object({ taskId: z.string().uuid(), start: hhmm.describe("Local start time HH:mm"), reason: z.string().max(300).optional() }))
    .max(30)
    .optional()
    .describe("Tasks to place at a time on that day. Leave out blocks and postpone to let GoalFlow draft the plan from free time."),
  postpone: z
    .array(z.object({ taskId: z.string().uuid(), toDate: isoDate, toTime: hhmm.optional(), reason: z.string().max(300).optional() }))
    .max(30)
    .optional()
    .describe("Tasks to move to a later day."),
  priorities: z.array(z.string().uuid()).max(3).optional().describe("Up to three task ids to do first."),
  notes: z.array(z.string().max(500)).max(5).optional(),
});

export const RescheduleInput = z.object({
  moves: z
    .array(z.object({ taskId: z.string().uuid(), toDate: isoDate, toTime: hhmm.optional(), reason: z.string().max(300).optional() }))
    .max(30)
    .optional()
    .describe("Tasks to move. Leave out to let GoalFlow move tasks off overloaded days in the next two weeks."),
  note: z.string().max(500).optional(),
});

export const HabitCheckinInput = z.object({
  habitId: z.string().uuid(),
  date: isoDate.optional().describe("Local date. Defaults to today. Future days are not allowed."),
  done: z
    .boolean()
    .default(true)
    .describe("false proposes removing a check-in. For a habit to quit (kind \"quit\"), false logs a slip and true clears one."),
  value: z
    .number()
    .min(0)
    .max(MAX_HABIT_VALUE)
    .optional()
    .describe("For amount or duration habits: the day's new total, in the habit's unit (minutes for duration). Add to todayTotal from list_habits when the person reports more of it. Leave out for done-or-not habits."),
});

type Requested = { taskId: string; toDate: string; toTime: string | null; reason: string };

async function busyOn(userId: string, tz: string, date: string, excludeIds: Set<string>): Promise<Interval[]> {
  const { start, end } = dayBounds(date, tz);
  const [rows, commitments] = await Promise.all([
    db()
      .select({ id: s.tasks.id, title: s.tasks.title, start: s.tasks.scheduledStart, end: s.tasks.scheduledEnd })
      .from(s.tasks)
      .where(and(eq(s.tasks.userId, userId), inArray(s.tasks.status, OPEN), isNotNull(s.tasks.scheduledEnd), lt(s.tasks.scheduledStart, end), gte(s.tasks.scheduledEnd, start))),
    db().select().from(s.schedules).where(eq(s.schedules.userId, userId)),
  ]);
  return [
    ...rows.filter((r) => !excludeIds.has(r.id)).map((r) => ({ id: r.id, label: r.title, start: r.start!, end: r.end!, kind: "task" as const })),
    ...commitmentsOn(date, tz, commitments),
  ];
}

/** Rounds up to the next 5 minutes, so a slot found "from now" never starts in the past. */
const ceil5 = (d: Date) => new Date(Math.ceil(d.getTime() / 300_000) * 300_000);

const durationOf = (t: s.Task) => (t.scheduledStart && t.scheduledEnd ? (t.scheduledEnd.getTime() - t.scheduledStart.getTime()) / 60_000 : (t.estimatedMinutes ?? 30));

/**
 * Checks requested moves against the person's real data. Invalid moves are dropped with a warning;
 * unscheduled tasks without a time get the first free slot on the target day; overlaps and
 * over-capacity days are reported so the person sees them before deciding.
 */
async function buildMoves(ctx: ToolContext, requested: Requested[]) {
  const { userId, prefs } = ctx;
  const tz = prefs.timezone;
  const now = ctx.now ?? new Date();
  const today = todayIn(tz, now);
  const warnings: string[] = [];
  const ids = [...new Set(requested.map((r) => r.taskId))];
  const rows = ids.length ? await db().select().from(s.tasks).where(and(eq(s.tasks.userId, userId), inArray(s.tasks.id, ids))) : [];
  const byId = new Map(rows.map((t) => [t.id, t]));
  const movingIds = new Set(ids);
  const busyCache = new Map<string, Interval[]>();
  const busy = async (date: string) => {
    if (!busyCache.has(date)) busyCache.set(date, await busyOn(userId, tz, date, movingIds));
    return busyCache.get(date)!;
  };
  const moves: ScheduleMove[] = [];
  const seen = new Set<string>();
  for (const r of requested) {
    const t = byId.get(r.taskId);
    if (!t) {
      warnings.push("A task id that does not exist was skipped.");
      continue;
    }
    if (seen.has(t.id)) continue;
    if (!OPEN.includes(t.status)) {
      warnings.push(`“${t.title}” is already ${t.status}, so it was left alone.`);
      continue;
    }
    if (r.toDate < today || r.toDate > addDays(today, MAX_AHEAD_DAYS)) {
      warnings.push(`“${t.title}”: ${r.toDate} is in the past or too far ahead, so it was skipped.`);
      continue;
    }
    const minutes = durationOf(t);
    let time = r.toTime ?? (t.scheduledStart ? instantToLocal(t.scheduledStart, tz).time : null);
    const dayBusy = await busy(r.toDate);
    if (!time) {
      const slot = findFreeSlot(r.toDate, tz, prefs, dayBusy, minutes, r.toDate === today ? ceil5(now) : undefined);
      if (!slot) {
        warnings.push(`No free time on ${r.toDate} for “${t.title}” (${minutes} min), so it was skipped.`);
        continue;
      }
      time = instantToLocal(slot.start, tz).time;
    }
    const start = localToInstant(r.toDate, time, tz);
    const end = new Date(start.getTime() + minutes * 60_000);
    if (t.dueAt && start >= t.dueAt) {
      warnings.push(`“${t.title}” would start after its deadline (${formatInstant(t.dueAt, tz, "yyyy-MM-dd HH:mm")}), so it was skipped.`);
      continue;
    }
    if (r.toDate === today && start < now) warnings.push(`“${t.title}” is planned for ${time}, which has already passed.`);
    for (const b of dayBusy) if (overlaps({ start, end }, b)) warnings.push(`“${t.title}” at ${time} overlaps “${b.label}”.`);
    dayBusy.push({ id: t.id, label: t.title, start, end, kind: "task" });
    seen.add(t.id);
    moves.push({
      taskId: t.id,
      title: t.title,
      fromLabel: t.scheduledStart ? formatInstant(t.scheduledStart, tz, "yyyy-MM-dd HH:mm") : t.dueAt ? `due ${formatInstant(t.dueAt, tz, "yyyy-MM-dd")}` : null,
      toDate: r.toDate,
      toTime: time,
      expected: { start: t.scheduledStart?.toISOString() ?? null, due: t.dueAt?.toISOString() ?? null },
      reason: r.reason.slice(0, 300),
    });
  }

  // Capacity after the moves, for each day touched.
  const days = [...new Set(moves.map((m) => m.toDate))].sort();
  if (days.length) {
    const from = dayBounds(days[0]!, tz).start;
    const to = dayBounds(days.at(-1)!, tz).end;
    const open = await db()
      .select()
      .from(s.tasks)
      .where(
        and(
          eq(s.tasks.userId, userId),
          inArray(s.tasks.status, OPEN),
          or(and(gte(s.tasks.scheduledStart, from), lt(s.tasks.scheduledStart, to)), and(gte(s.tasks.dueAt, from), lt(s.tasks.dueAt, to))),
        ),
      );
    const after = new Map(open.map((t) => [t.id, toLoadTask(t)]));
    for (const m of moves) {
      const t = byId.get(m.taskId)!;
      const start = localToInstant(m.toDate, m.toTime!, tz);
      after.set(t.id, { ...toLoadTask(t), scheduledStart: start, scheduledEnd: new Date(start.getTime() + durationOf(t) * 60_000) });
    }
    for (const l of workloadByDay(eachDate(days[0]!, days.at(-1)!), tz, [...after.values()], prefs))
      if (days.includes(l.date) && l.overload > 0) warnings.push(`${l.date} would be over capacity by ${l.overload} min.`);
  }
  return { moves, warnings: [...new Set(warnings)] };
}

const result = (row: { id: string }, extra: Record<string, unknown>) => ({
  suggestionId: row.id,
  status: "pending" as const,
  message: "Saved as a suggestion. Nothing changed yet: the person must accept it in GoalFlow.",
  ...extra,
});

/** Builds GoalFlow's own plan for a day: open tasks due that day go into free time by priority. */
async function draftDayPlan(ctx: ToolContext, date: string): Promise<{ requested: Requested[]; priorities: string[]; notes: string[] }> {
  const { userId, prefs } = ctx;
  const tz = prefs.timezone;
  const now = ctx.now ?? new Date();
  const { start, end } = dayBounds(date, tz);
  const tasks = await db()
    .select()
    .from(s.tasks)
    .where(and(eq(s.tasks.userId, userId), inArray(s.tasks.status, OPEN), or(and(gte(s.tasks.scheduledStart, start), lt(s.tasks.scheduledStart, end)), and(gte(s.tasks.dueAt, start), lt(s.tasks.dueAt, end)))));
  const rank = (t: s.Task) => [PRIORITY_RANK[t.priority], t.dueAt?.getTime() ?? Infinity] as const;
  const sorted = [...tasks].sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1]);
  const capacity = dailyCapacityMinutes(date, prefs);
  const scheduled = sorted.filter((t) => t.scheduledStart);
  let used = scheduled.reduce((sum, t) => sum + plannedMinutes(toLoadTask(t)), 0);
  const busy = await busyOn(userId, tz, date, new Set());
  const requested: Requested[] = [];
  const notes: string[] = [];
  const unplaced: string[] = [];
  for (const t of sorted.filter((x) => !x.scheduledStart)) {
    const minutes = durationOf(t);
    if (used + minutes > capacity) {
      unplaced.push(t.title);
      continue;
    }
    const slot = findFreeSlot(date, tz, prefs, busy, minutes, date === todayIn(tz, now) ? ceil5(now) : undefined);
    if (!slot || (t.dueAt && slot.start >= t.dueAt)) {
      unplaced.push(t.title);
      continue;
    }
    busy.push({ id: t.id, label: t.title, start: slot.start, end: slot.end, kind: "task" });
    used += minutes;
    requested.push({ taskId: t.id, toDate: date, toTime: instantToLocal(slot.start, tz).time, reason: `Free time for a ${t.priority} priority task due today.` });
  }
  // Over capacity: move the lowest-priority scheduled, non-critical tasks to the next day with room.
  if (used > capacity) {
    const horizon = eachDate(date, addDays(date, 14));
    const later = await db()
      .select()
      .from(s.tasks)
      .where(and(eq(s.tasks.userId, userId), inArray(s.tasks.status, OPEN), gte(s.tasks.scheduledStart, start), lt(s.tasks.scheduledStart, dayBounds(horizon.at(-1)!, tz).end)));
    const loads = workloadByDay(horizon, tz, later.map(toLoadTask), prefs);
    const { proposals } = proposeRebalance(loads.slice(0, 1).concat(loads.slice(1).map((l) => ({ ...l, overload: 0 }))), later.map(toLoadTask), tz, prefs);
    for (const p of proposals) requested.push({ taskId: p.taskId, toDate: p.toDate, toTime: null, reason: p.reason });
  }
  if (unplaced.length) notes.push(`No room today for: ${unplaced.join(", ")}. Consider moving their deadlines or dropping something.`);
  const overdue = await db()
    .select({ id: s.tasks.id })
    .from(s.tasks)
    .where(and(eq(s.tasks.userId, userId), inArray(s.tasks.status, OPEN), lt(s.tasks.dueAt, start)));
  if (overdue.length) notes.push(`${overdue.length} overdue task${overdue.length === 1 ? " needs" : "s need"} a new deadline; that stays your call.`);
  return { requested, priorities: sorted.slice(0, 3).map((t) => t.id), notes };
}

export async function proposeDayPlan(ctx: ToolContext, input: z.infer<typeof DayPlanInput>, source: "ai" | "rules") {
  await assertProposalRoom(ctx.userId);
  const tz = ctx.prefs.timezone;
  const today = todayIn(tz, ctx.now);
  const date = input.date ?? today;
  if (date < today) throw new ToolInputError("Only today or a later day can be planned.");
  await materializeRecurring(ctx.userId, dayBounds(date, tz).start, dayBounds(addDays(date, 14), tz).end);
  const auto = !input.blocks?.length && !input.postpone?.length;
  const drafted = auto ? await draftDayPlan(ctx, date) : null;
  const requested: Requested[] = drafted?.requested ?? [
    ...(input.blocks ?? []).map((b) => ({ taskId: b.taskId, toDate: date, toTime: b.start, reason: b.reason ?? "" })),
    ...(input.postpone ?? []).map((p) => ({ taskId: p.taskId, toDate: p.toDate, toTime: p.toTime ?? null, reason: p.reason ?? "" })),
  ];
  const { moves, warnings } = await buildMoves(ctx, requested);
  const priorityIds = drafted?.priorities ?? input.priorities ?? [];
  const titles = priorityIds.length
    ? (await db().select({ id: s.tasks.id, title: s.tasks.title }).from(s.tasks).where(and(eq(s.tasks.userId, ctx.userId), inArray(s.tasks.id, priorityIds))))
    : [];
  const priorities = priorityIds.map((id) => titles.find((t) => t.id === id)?.title).filter((x): x is string => Boolean(x));
  const notes = [...(drafted?.notes ?? []), ...(input.notes ?? [])];
  if (!moves.length) return { status: "nothing_to_change" as const, message: "Nothing needs to move for this day.", priorities, notes, warnings };
  const row = await createSuggestion(ctx.userId, {
    kind: "day_plan",
    title: date === today ? "Plan for today" : `Plan for ${date}`,
    payload: { date, moves, priorities, notes, warnings },
    source,
  });
  return result(row, { date, moves: moves.map(({ expected: _e, ...m }) => m), priorities, notes, warnings });
}

export async function proposeReschedule(ctx: ToolContext, input: z.infer<typeof RescheduleInput>, source: "ai" | "rules") {
  await assertProposalRoom(ctx.userId);
  const tz = ctx.prefs.timezone;
  const today = todayIn(tz, ctx.now);
  let requested: Requested[];
  const notes: string[] = input.note ? [input.note] : [];
  if (input.moves?.length) {
    requested = input.moves.map((m) => ({ taskId: m.taskId, toDate: m.toDate, toTime: m.toTime ?? null, reason: m.reason ?? "" }));
  } else {
    const horizon = eachDate(today, addDays(today, 13));
    await materializeRecurring(ctx.userId, dayBounds(today, tz).start, dayBounds(horizon.at(-1)!, tz).end);
    const open = await db()
      .select()
      .from(s.tasks)
      .where(and(eq(s.tasks.userId, ctx.userId), inArray(s.tasks.status, OPEN), or(gte(s.tasks.scheduledStart, dayBounds(today, tz).start), gte(s.tasks.dueAt, dayBounds(today, tz).start))));
    const loads = workloadByDay(horizon, tz, open.map(toLoadTask), ctx.prefs);
    const { proposals, unresolved } = proposeRebalance(loads, open.map(toLoadTask), tz, ctx.prefs);
    requested = proposals.map((p) => ({ taskId: p.taskId, toDate: p.toDate, toTime: null, reason: p.reason }));
    for (const u of unresolved) notes.push(`${u.date} stays over capacity by ${u.overload} min; only critical tasks or deadlines are left there.`);
  }
  const { moves, warnings } = await buildMoves(ctx, requested);
  if (!moves.length) return { status: "nothing_to_change" as const, message: "No tasks need to move.", notes, warnings };
  const row = await createSuggestion(ctx.userId, {
    kind: "reschedule",
    title: moves.length === 1 ? `Move “${moves[0]!.title}”` : `Move ${moves.length} tasks`,
    payload: { date: null, moves, priorities: [], notes, warnings },
    source,
  });
  return result(row, { moves: moves.map(({ expected: _e, ...m }) => m), notes, warnings });
}

export async function proposeHabitCheckin(ctx: ToolContext, input: z.infer<typeof HabitCheckinInput>, source: "ai" | "rules") {
  await assertProposalRoom(ctx.userId);
  const today = todayIn(ctx.prefs.timezone, ctx.now);
  const date = input.date ?? today;
  const [h] = await db().select().from(s.habits).where(and(eq(s.habits.id, input.habitId), eq(s.habits.userId, ctx.userId)));
  if (!h) throw new ToolInputError("Habit not found.");
  if (h.archivedAt) throw new ToolInputError("That habit is archived.");
  if (date > today) throw new ToolInputError("A day that hasn't happened yet can't be checked in.");
  if (date < h.startDate) throw new ToolInputError("That day is before the habit started.");
  const [existing] = await db()
    .select({ id: s.habitCheckins.id, value: s.habitCheckins.value })
    .from(s.habitCheckins)
    .where(and(eq(s.habitCheckins.habitId, h.id), eq(s.habitCheckins.userId, ctx.userId), eq(s.habitCheckins.date, date)));
  const day = date === today ? "today" : date;
  if (input.value !== undefined) {
    if (h.measure === "check") throw new ToolInputError("This habit is logged as done or not; leave out value.");
    const value = Math.round(input.value * 100) / 100;
    if ((existing?.value ?? (h.kind === "build" ? null : 0)) === value) return { status: "nothing_to_change" as const, message: `That day is already logged as ${formatHabitValue(h, value)}.` };
    const amount = formatHabitValue(h, value);
    const row = await createSuggestion(ctx.userId, {
      kind: "habit_checkin",
      title: `Log ${amount} for “${h.title}” ${day === "today" ? "today" : `on ${day}`}`,
      payload: { habitId: h.id, habitTitle: h.title, date, done: true, value, valueLabel: amount, previousLabel: existing?.value != null ? formatHabitValue(h, existing.value) : null },
      source,
    });
    return result(row, { habit: h.title, date, value, unit: h.measure === "duration" ? "minutes" : h.unit });
  }
  if (h.measure !== "check" && h.kind === "quit" && !input.done)
    throw new ToolInputError(`This habit has a daily limit in ${h.measure === "duration" ? "minutes" : h.unit}. Pass value: the day's new total.`);
  // For a habit to quit, "done" is a clean day and a stored row is the slip. A measured habit you
  // build is done once the day's total reaches its target; done without a value logs the target.
  const isGood = entryMet(h, existing ? existing.value : undefined);
  if (isGood === input.done) {
    const message = h.kind === "quit" ? (input.done ? "That day has no slip logged." : "A slip is already logged for that day.") : input.done ? "That day is already checked in." : "That day has no check-in.";
    return { status: "nothing_to_change" as const, message };
  }
  const verb = h.kind === "quit" ? (input.done ? "Clear the slip for" : "Log a slip for") : input.done ? "Check in" : "Remove check-in for";
  const row = await createSuggestion(ctx.userId, {
    kind: "habit_checkin",
    title: `${verb} “${h.title}” ${day === "today" ? "today" : `on ${day}`}`,
    payload: {
      habitId: h.id,
      habitTitle: h.title,
      date,
      done: input.done,
      quit: h.kind === "quit",
      ...(h.measure !== "check" && h.kind === "build" && input.done ? { value: h.target ?? 0, valueLabel: formatHabitValue(h, h.target ?? 0) } : {}),
    },
    source,
  });
  return result(row, { habit: h.title, date, done: input.done });
}
