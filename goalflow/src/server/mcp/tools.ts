import { and, asc, eq, inArray, lt } from "drizzle-orm";
import { z } from "zod";
import { GOAL_STATUSES, PERIOD_TYPES, PRIORITIES, SUGGESTION_KIND_LABEL, SUGGESTION_STATUSES, TASK_STATUSES, type TaskStatus } from "@/lib/constants";
import { addDays, dayBounds, eachDate, formatInstant, localToInstant, todayIn } from "@/lib/domain/periods";
import { dailyCapacityMinutes, plannedMinutes, workloadByDay } from "@/lib/domain/scheduling";
import { isoDate } from "@/lib/validation/common";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { assistantBrief } from "@/server/services/assistant";
import { getGoalDetail, loadGoalForest } from "@/server/services/goals";
import { listSharedGoals } from "@/server/services/shared-goals";
import { listHabits, type HabitSummary } from "@/server/services/habits";
import { periodReview } from "@/server/services/reviews";
import { createSuggestion, ProposedTaskSchema, type ProposedTask } from "@/server/services/suggestions";
import { findScheduleConflicts, getTask, listTasks, materializeRecurring, tasksInRange, toLoadTask } from "@/server/services/tasks";

/**
 * GoalFlow's MCP tools, as plain functions of the authorized person. Each returns JSON-safe data
 * with times already in the person's zone. Read tools never write. `proposeTasks` only saves a
 * pending suggestion: real tasks are created only when the person accepts it in the app.
 *
 * Privacy: task notes, journal entries and note bodies are never returned to the model.
 */
export type ToolContext = { userId: string; prefs: s.Preferences; now?: Date };

const OPEN: TaskStatus[] = ["todo", "in_progress", "blocked"];
const MAX_PENDING_SUGGESTIONS = 50;

const local = (d: Date | null, tz: string) => (d ? formatInstant(d, tz, "yyyy-MM-dd HH:mm") : null);

function taskSummary(t: s.Task, tz: string, goalTitle?: string | null) {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    start: local(t.scheduledStart, tz),
    end: local(t.scheduledEnd, tz),
    due: local(t.dueAt, tz),
    estimatedMinutes: t.estimatedMinutes,
    actualMinutes: t.actualMinutes,
    goalId: t.goalId,
    goal: goalTitle ?? null,
    carriedOver: t.carryOverCount,
  };
}

// ---------------------------------------------------------------- inputs

export const GetTodayInput = z.object({ date: isoDate.optional().describe("Local date YYYY-MM-DD. Defaults to today.") });
export const ListTasksInput = z.object({
  view: z.enum(["all", "today", "overdue", "unscheduled", "upcoming", "completed"]).optional(),
  status: z.array(z.enum(TASK_STATUSES)).optional(),
  priority: z.enum(PRIORITIES).optional(),
  goalId: z.string().uuid().optional(),
  query: z.string().max(100).optional().describe("Text to search for in task titles."),
  limit: z.number().int().min(1).max(100).default(50),
});
export const IdInput = z.object({ id: z.string().uuid() });
export const NoInput = z.object({});
export const ListGoalsInput = z.object({ status: z.array(z.enum(GOAL_STATUSES)).optional().describe("Defaults to not started and active goals.") });
export const CalendarInput = z.object({
  from: isoDate.optional().describe("First local date. Defaults to today."),
  days: z.number().int().min(1).max(31).default(7),
});
export const ReviewInput = z.object({ type: z.enum(PERIOD_TYPES), date: isoDate.optional().describe("Any date inside the period. Defaults to today.") });
export const ListSuggestionsInput = z.object({ status: z.array(z.enum(SUGGESTION_STATUSES)).optional().describe("Defaults to pending.") });
export const ProposeTasksInput = z.object({
  title: z.string().trim().min(1).max(200).optional().describe("Short label for the proposal, e.g. 'Tasks for tomorrow'."),
  tasks: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(300),
        date: isoDate.nullable().default(null).describe("Local date YYYY-MM-DD, or null."),
        time: z
          .string()
          .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
          .nullable()
          .default(null)
          .describe("Local start time HH:mm, or null for a task with only a due date."),
        estimatedMinutes: z.number().int().min(5).max(720).nullable().default(null),
        priority: z.enum(PRIORITIES).default("medium"),
        goalId: z.string().uuid().nullable().default(null).describe("Optional goal id from list_goals."),
      }),
    )
    .min(1)
    .max(20),
});

// ---------------------------------------------------------------- read tools

export async function getToday(ctx: ToolContext, input: z.infer<typeof GetTodayInput>) {
  const { userId, prefs } = ctx;
  const tz = prefs.timezone;
  const now = ctx.now ?? new Date();
  const date = input.date ?? todayIn(tz, now);
  const { start, end } = dayBounds(date, tz);
  await materializeRecurring(userId, start, end);
  const [rows, overdue, habits] = await Promise.all([
    tasksInRange(userId, start, end),
    db()
      .select({ task: s.tasks, goalTitle: s.goals.title })
      .from(s.tasks)
      .leftJoin(s.goals, eq(s.goals.id, s.tasks.goalId))
      .where(and(eq(s.tasks.userId, userId), inArray(s.tasks.status, OPEN), lt(s.tasks.dueAt, start)))
      .orderBy(asc(s.tasks.dueAt))
      .limit(30),
    listHabits(userId, date, prefs.weekStartsOn),
  ]);
  const open = rows.filter((r) => OPEN.includes(r.task.status));
  return {
    date,
    timezone: tz,
    capacityMinutes: dailyCapacityMinutes(date, prefs),
    plannedMinutes: open.reduce((sum, r) => sum + plannedMinutes(toLoadTask(r.task)), 0),
    tasks: rows.map((r) => taskSummary(r.task, tz, r.goalTitle)),
    overdue: overdue.map((r) => taskSummary(r.task, tz, r.goalTitle)),
    habits: habits.map((h) => ({ ...habitShape(h), dueToday: h.dueToday, doneToday: h.doneToday, streak: h.streak })),
  };
}

export async function listTasksTool(ctx: ToolContext, input: z.infer<typeof ListTasksInput>) {
  const tz = ctx.prefs.timezone;
  const rows = await listTasks(ctx.userId, tz, { view: input.view, status: input.status, priority: input.priority, goalId: input.goalId, q: input.query }, ctx.now);
  return { total: rows.length, tasks: rows.slice(0, input.limit).map((r) => taskSummary(r.task, tz, r.goalTitle)) };
}

export async function getTaskTool(ctx: ToolContext, input: z.infer<typeof IdInput>) {
  const tz = ctx.prefs.timezone;
  const row = await getTask(ctx.userId, input.id);
  if (!row) return null;
  return {
    ...taskSummary(row.task, tz, row.goal?.title),
    description: row.task.description.slice(0, 2000),
    recurring: Boolean(row.task.recurringRuleId || row.task.recurrenceParentId),
    parent: row.parent,
    checklist: row.checklist.map((c) => ({ title: c.title, done: c.done })),
    subtasks: row.subtasks.map((t) => ({ id: t.id, title: t.title, status: t.status })),
    dependsOn: row.deps,
  };
}

/**
 * What a habit is and how it is logged, for the model: kind "quit" means doneToday is "clean so
 * far" and a slip is logged with done false; amount/duration habits log the day's total in `unit`.
 */
function habitShape(h: HabitSummary) {
  const { habit } = h;
  return {
    id: habit.id,
    title: habit.title,
    kind: habit.kind,
    measure: habit.measure,
    ...(habit.measure === "check" ? {} : { unit: habit.measure === "duration" ? "minutes" : habit.unit, [habit.kind === "quit" ? "dailyLimit" : "dailyTarget"]: habit.target, todayTotal: h.todayValue }),
    ...(habit.kind === "quit" ? { slippedToday: h.slippedToday } : {}),
  };
}

export async function listHabitsTool(ctx: ToolContext) {
  const today = todayIn(ctx.prefs.timezone, ctx.now);
  const habits = await listHabits(ctx.userId, today, ctx.prefs.weekStartsOn);
  return {
    today,
    habits: habits.map((h) => ({
      ...habitShape(h),
      frequency: h.habit.frequency,
      reminderTime: h.habit.reminderTime,
      goal: h.goalTitle,
      dueToday: h.dueToday,
      doneToday: h.doneToday,
      streak: h.streak,
      week: h.week,
      consistency30: h.consistency30,
    })),
  };
}

export async function listGoalsTool(ctx: ToolContext, input: z.infer<typeof ListGoalsInput>) {
  const today = todayIn(ctx.prefs.timezone, ctx.now);
  const forest = await loadGoalForest(ctx.userId, today);
  const statuses = input.status ?? ["not_started", "active"];
  return {
    today,
    goals: forest.goals
      .filter((g) => statuses.includes(g.status))
      .slice(0, 200)
      .map((g) => ({
        id: g.id,
        parentId: g.parentId,
        title: g.title,
        level: g.level,
        category: g.category,
        status: g.status,
        start: g.startDate,
        target: g.targetDate,
        progressPct: Math.round(g.progress.pct),
        expectedPct: Math.round(g.expected),
        pace: g.pace,
      })),
  };
}

/**
 * Shared and couple goals the person takes part in: titles and overall progress only. Other
 * people's tasks, comments and contributions are never returned, because they didn't approve this
 * app; the person's own tasks in these goals come through list_tasks and get_today.
 */
export async function listSharedGoalsTool(ctx: ToolContext) {
  const today = todayIn(ctx.prefs.timezone, ctx.now);
  const cards = await listSharedGoals(ctx.userId, today, ctx.now ?? new Date());
  return {
    today,
    goals: cards.slice(0, 100).map((c) => {
      const me = c.people.find((p) => p.userId === ctx.userId);
      return {
        id: c.goal.id,
        title: c.goal.title,
        kind: c.goal.kind,
        myRole: c.role,
        status: c.goal.status,
        start: c.goal.startDate,
        target: c.goal.targetDate,
        progressPct: Math.round(c.progress.pct),
        expectedPct: Math.round(c.expected),
        pace: c.pace,
        people: c.people.length,
        myOpenTasks: me?.open ?? 0,
        myDoneTasks: me?.done ?? 0,
      };
    }),
  };
}

export async function getGoalTool(ctx: ToolContext, input: z.infer<typeof IdInput>) {
  const tz = ctx.prefs.timezone;
  const d = await getGoalDetail(ctx.userId, input.id, ctx.prefs);
  if (!d) return null;
  const g = d.goal;
  return {
    id: g.id,
    title: g.title,
    description: g.description.slice(0, 2000),
    level: g.level,
    category: g.category,
    status: g.status,
    start: g.startDate,
    target: g.targetDate,
    metric: { type: g.metricType, unit: g.unit, current: g.currentValue, target: g.targetValue },
    progressPct: Math.round(g.progress.pct),
    progressExplanation: g.progress.explanation,
    expectedPct: Math.round(g.expected),
    pace: g.pace,
    parents: d.ancestors.map((a) => ({ id: a.id, title: a.title })),
    children: d.children.map((c) => ({ id: c.id, title: c.title, progressPct: Math.round(c.progress.pct) })),
    milestones: d.milestones.map((m) => ({ title: m.title, due: m.dueDate, done: Boolean(m.completedAt) })),
    tasks: d.tasks.slice(0, 50).map((t) => taskSummary(t, tz)),
    effort: d.effort,
  };
}

export async function getCalendarTool(ctx: ToolContext, input: z.infer<typeof CalendarInput>) {
  const tz = ctx.prefs.timezone;
  const from = input.from ?? todayIn(tz, ctx.now);
  const to = addDays(from, input.days - 1);
  const start = dayBounds(from, tz).start;
  const end = dayBounds(to, tz).end;
  await materializeRecurring(ctx.userId, start, end);
  const rows = await tasksInRange(ctx.userId, start, end);
  const dates = eachDate(from, to);
  const loads = workloadByDay(dates, tz, rows.map((r) => toLoadTask(r.task)), ctx.prefs);
  return {
    timezone: tz,
    days: loads.map((l) => ({
      date: l.date,
      capacityMinutes: l.capacity,
      plannedMinutes: l.planned,
      overloadMinutes: l.overload,
      tasks: rows.filter((r) => l.taskIds.includes(r.task.id) || (r.task.status === "done" && local(r.task.scheduledStart ?? r.task.dueAt, tz)?.startsWith(l.date))).map((r) => taskSummary(r.task, tz, r.goalTitle)),
    })),
  };
}

export async function getPeriodReviewTool(ctx: ToolContext, input: z.infer<typeof ReviewInput>) {
  const date = input.date ?? todayIn(ctx.prefs.timezone, ctx.now);
  const r = await periodReview(ctx.userId, ctx.prefs, input.type, date, ctx.now);
  const m = r.metrics;
  // Journal and note text is shared only if the person turned it on in Settings.
  const journal = ctx.prefs.aiShareJournal ? r.notes.slice(0, 10).map((n) => ({ title: n.title, kind: n.kind, date: n.journalDate, excerpt: n.body.slice(0, 600) })) : undefined;
  return {
    ...(journal ? { journal } : { journal: "Not shared. The person can allow it in Settings." }),
    period: { type: input.type, start: r.period.start, end: r.period.end, label: r.period.label },
    metrics: {
      planned: m.planned,
      completed: m.completed,
      completionRate: m.completionRate,
      onTimeRate: m.onTimeRate,
      plannedMinutes: m.plannedMinutes,
      focusMinutes: m.focusMinutes,
      deferred: m.deferred,
      blocked: m.blocked,
      carriedOver: m.carriedOver,
      minutesByCategory: m.minutesByCategory,
      unfinished: m.unfinished.slice(0, 30),
      done: m.done.slice(0, 30),
    },
    previous: { completed: r.prevMetrics.completed, completionRate: r.prevMetrics.completionRate, focusMinutes: r.prevMetrics.focusMinutes },
    goals: r.goals.map((g) => ({ id: g.id, title: g.title, level: g.level, progressPct: Math.round(g.progress.pct), expectedPct: Math.round(g.expected), pace: g.pace })),
  };
}

export async function listSuggestionsTool(ctx: ToolContext, input: z.infer<typeof ListSuggestionsInput>) {
  const rows = await db()
    .select()
    .from(s.aiSuggestions)
    .where(and(eq(s.aiSuggestions.userId, ctx.userId), inArray(s.aiSuggestions.status, input.status ?? ["pending"])))
    .orderBy(asc(s.aiSuggestions.createdAt))
    .limit(50);
  return {
    suggestions: rows.map((r) => ({ id: r.id, kind: SUGGESTION_KIND_LABEL[r.kind], title: r.title, status: r.status, source: r.source, createdAt: local(r.createdAt, ctx.prefs.timezone) })),
  };
}

export async function getAssistantBriefTool(ctx: ToolContext) {
  const b = await assistantBrief(ctx.userId, ctx.prefs, ctx.now);
  return { next: b.next, risks: b.risks.map((r) => ({ level: r.level, text: r.text })), openTasks: b.openCount, capacityTodayMinutes: b.capacityToday };
}

// ---------------------------------------------------------------- propose (no data change)

export class ToolInputError extends Error {}

/** Refuses new proposals while too many are already waiting for the person. */
export async function assertProposalRoom(userId: string) {
  const pending = await db()
    .select({ id: s.aiSuggestions.id })
    .from(s.aiSuggestions)
    .where(and(eq(s.aiSuggestions.userId, userId), eq(s.aiSuggestions.status, "pending")))
    .limit(MAX_PENDING_SUGGESTIONS);
  if (pending.length >= MAX_PENDING_SUGGESTIONS) throw new ToolInputError("There are too many suggestions waiting for review. Ask the person to accept or dismiss some first.");
}

/**
 * Saves a pending "tasks" suggestion for the person to accept or dismiss. Checks goal links,
 * past dates and overlaps now, so the person sees problems before deciding. Creates no tasks.
 */
export async function proposeTasks(ctx: ToolContext, input: z.infer<typeof ProposeTasksInput>, source: "ai" | "rules") {
  const { userId, prefs } = ctx;
  const tz = prefs.timezone;
  const today = todayIn(tz, ctx.now);
  await assertProposalRoom(userId);

  const goalIds = [...new Set(input.tasks.map((t) => t.goalId).filter((x): x is string => Boolean(x)))];
  const ownGoals = goalIds.length
    ? new Set((await db().select({ id: s.goals.id }).from(s.goals).where(and(eq(s.goals.userId, userId), inArray(s.goals.id, goalIds)))).map((g) => g.id))
    : new Set<string>();

  const warnings: string[] = [];
  const tasks: ProposedTask[] = input.tasks.map((t) => {
    const task = ProposedTaskSchema.parse({ ...t, goalId: t.goalId && ownGoals.has(t.goalId) ? t.goalId : null, time: t.date ? t.time : null });
    if (t.goalId && !ownGoals.has(t.goalId)) warnings.push(`“${task.title}”: the linked goal was not found, so it is left unlinked.`);
    if (t.time && !t.date) warnings.push(`“${task.title}”: a time was given without a date, so it has no time.`);
    if (task.date && task.date < today) warnings.push(`“${task.title}” is dated in the past (${task.date}).`);
    return task;
  });

  // Overlaps with the saved schedule and with each other.
  const mine: { title: string; start: Date; end: Date }[] = [];
  for (const t of tasks) {
    if (!t.date || !t.time) continue;
    const start = localToInstant(t.date, t.time, tz);
    const end = new Date(start.getTime() + (t.estimatedMinutes ?? 30) * 60_000);
    const conflicts = await findScheduleConflicts(db(), userId, tz, { start, end });
    for (const c of conflicts.slice(0, 2)) warnings.push(`“${t.title}” overlaps “${c.label}” (${local(c.start, tz)}–${formatInstant(c.end, tz, "HH:mm")}).`);
    for (const o of mine) if (start < o.end && o.start < end) warnings.push(`“${t.title}” overlaps “${o.title}” in this proposal.`);
    mine.push({ title: t.title, start, end });
  }

  const title = input.title ?? (tasks.length === 1 ? tasks[0]!.title : `${tasks.length} new tasks`);
  const row = await createSuggestion(userId, { kind: "tasks", title, payload: { tasks, warnings }, source });
  return {
    suggestionId: row.id,
    status: "pending" as const,
    message: "Saved as a suggestion. Nothing was added yet: the person must accept it in GoalFlow.",
    tasks,
    warnings,
  };
}
