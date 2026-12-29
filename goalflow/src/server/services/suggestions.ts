import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { SuggestionKind, SuggestionStatus } from "@/lib/constants";
import type { DraftPlan } from "@/lib/domain/breakdown";
import { PRIORITIES } from "@/lib/constants";
import { isoDate } from "@/lib/validation/common";
import { MAX_HABIT_VALUE } from "@/lib/validation/habit";
import { ApplyPlanSchema, type ApplyPlan } from "@/lib/validation/goal";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { audit } from "./audit";
import { applyPlan } from "./goals";
import { todayIn } from "@/lib/domain/periods";
import { getPreferences } from "./account";
import { logHabit } from "./habits";
import { insertQuickTask, moveTaskInTx } from "./tasks";
import { applyLifestyle, LifestylePayloadSchema, type LifestylePayload, type LifestyleResult } from "./lifestyle-suggestions";

/**
 * Saved proposals from the planner or the AI. Creating one never touches real data.
 * Only `acceptSuggestion`, called for a person's explicit approval, runs the domain operation.
 */
export class SuggestionError extends Error {}

/** Stored payload for a goal plan: the full plan as it would be applied, plus context for review. */
export const GoalPlanPayloadSchema = z.object({
  plan: ApplyPlanSchema,
  workload: z
    .object({
      requiredHours: z.number(),
      plannedHoursPerWeek: z.number(),
      weeks: z.number(),
      capacityHours: z.number(),
      fits: z.boolean(),
      message: z.string(),
    })
    .nullable(),
  notes: z.array(z.string()).default([]),
  /** What to do each year, quarter, month, week and day, in words. */
  summary: z.array(z.object({ level: z.string(), text: z.string() })).default([]),
  warnings: z.array(z.string()).default([]),
});
export type GoalPlanPayload = z.infer<typeof GoalPlanPayloadSchema>;

/** Turns a drafted breakdown into an apply-ready plan with every item included. */
export function draftToApplyPlan(draft: DraftPlan, category: ApplyPlan["category"], description: string, settings: ApplyPlan["settings"] = null): ApplyPlan {
  return {
    category,
    description,
    goals: draft.goals.map((g) => ({ ...g, include: true })),
    milestones: draft.milestones.map(({ title, weight }) => ({ title, weight })),
    items: draft.items.map((i) => ({
      key: i.key,
      title: i.title,
      creator: i.creator,
      size: i.size,
      sizeUnit: i.sizeUnit,
      startDate: i.startDate,
      dueDate: i.dueDate,
      fixedDates: i.fixedDates,
      priority: i.priority,
    })),
    settings,
    tasks: draft.tasks.map((t) => ({ ...t, include: true })),
  };
}

/** Stored payload for a batch of new tasks, e.g. proposed by the assistant from plain language. */
export const ProposedTaskSchema = z.object({
  title: z.string().trim().min(1).max(300),
  date: isoDate.nullable(),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
  estimatedMinutes: z.number().int().min(5).max(720).nullable(),
  priority: z.enum(PRIORITIES),
  goalId: z.string().uuid().nullable().default(null),
});
export type ProposedTask = z.infer<typeof ProposedTaskSchema>;

export const TasksPayloadSchema = z.object({
  tasks: z.array(ProposedTaskSchema).min(1).max(20),
  /** Problems found when the proposal was made, e.g. overlaps, shown on review. */
  warnings: z.array(z.string()).default([]),
});
export type TasksPayload = z.infer<typeof TasksPayloadSchema>;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** A day plan or a reschedule: moves of existing open tasks to new days and times. */
export const ScheduleMoveSchema = z.object({
  taskId: z.string().uuid(),
  title: z.string().max(300),
  /** Local "YYYY-MM-DD HH:mm" before the move, for display. */
  fromLabel: z.string().max(40).nullable(),
  toDate: isoDate,
  toTime: hhmm.nullable(),
  /** The task's scheduled start and deadline (ISO) when proposed; accepting checks they haven't changed. */
  expected: z.object({ start: z.string().nullable(), due: z.string().nullable() }),
  reason: z.string().max(300).default(""),
});
export type ScheduleMove = z.infer<typeof ScheduleMoveSchema>;
export const SchedulePayloadSchema = z.object({
  date: isoDate.nullable().default(null),
  moves: z.array(ScheduleMoveSchema).min(1).max(50),
  /** Up to three task titles to focus on first. */
  priorities: z.array(z.string().max(300)).max(3).default([]),
  notes: z.array(z.string().max(500)).max(10).default([]),
  warnings: z.array(z.string()).default([]),
});
export type SchedulePayload = z.infer<typeof SchedulePayloadSchema>;

export const HabitCheckinPayloadSchema = z.object({
  habitId: z.string().uuid(),
  habitTitle: z.string().max(300),
  date: isoDate,
  done: z.boolean(),
  /** For amount/duration habits: the day's new total. */
  value: z.number().min(0).max(MAX_HABIT_VALUE).optional(),
  valueLabel: z.string().max(100).optional(),
  previousLabel: z.string().max(100).nullable().optional(),
  /** The habit is one to quit: done false is a slip. */
  quit: z.boolean().optional(),
});
export type HabitCheckinPayload = z.infer<typeof HabitCheckinPayloadSchema>;

type Source = "rules" | "ai";
type NewSuggestion =
  | { kind: "goal_plan"; title: string; payload: z.input<typeof GoalPlanPayloadSchema>; source: Source }
  | { kind: "tasks"; title: string; payload: TasksPayload; source: Source }
  | { kind: "day_plan" | "reschedule"; title: string; payload: SchedulePayload; source: Source }
  | { kind: "habit_checkin"; title: string; payload: HabitCheckinPayload; source: Source }
  | { kind: "lifestyle"; title: string; payload: LifestylePayload; source: Source };

const PAYLOAD_SCHEMA = {
  goal_plan: GoalPlanPayloadSchema,
  tasks: TasksPayloadSchema,
  day_plan: SchedulePayloadSchema,
  reschedule: SchedulePayloadSchema,
  habit_checkin: HabitCheckinPayloadSchema,
  lifestyle: LifestylePayloadSchema,
} as const;

export async function createSuggestion(userId: string, input: NewSuggestion, ex: Executor = db()) {
  const payload = PAYLOAD_SCHEMA[input.kind].parse(input.payload) as Record<string, unknown>;
  const [row] = await ex
    .insert(s.aiSuggestions)
    .values({ userId, kind: input.kind, title: input.title.slice(0, 200), payload, source: input.source })
    .returning();
  await audit(ex, userId, "suggestion", row!.id, "suggestion.created", { kind: input.kind, source: input.source });
  return row!;
}

export function listSuggestions(userId: string, statuses: SuggestionStatus[] = ["pending"], limit = 50) {
  return db()
    .select()
    .from(s.aiSuggestions)
    .where(and(eq(s.aiSuggestions.userId, userId), inArray(s.aiSuggestions.status, statuses)))
    .orderBy(desc(s.aiSuggestions.createdAt))
    .limit(limit);
}

export async function countPendingSuggestions(userId: string) {
  const [row] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(s.aiSuggestions)
    .where(and(eq(s.aiSuggestions.userId, userId), eq(s.aiSuggestions.status, "pending")));
  return row?.n ?? 0;
}

export async function getSuggestion(userId: string, id: string) {
  const [row] = await db()
    .select()
    .from(s.aiSuggestions)
    .where(and(eq(s.aiSuggestions.id, id), eq(s.aiSuggestions.userId, userId)));
  return row ?? null;
}

/** Reads a goal plan suggestion's payload, or throws if it is not a valid goal plan. */
export function goalPlanPayload(row: Pick<s.AiSuggestion, "kind" | "payload">): GoalPlanPayload {
  if (row.kind !== ("goal_plan" satisfies SuggestionKind)) throw new SuggestionError("This suggestion is not a goal plan.");
  const parsed = GoalPlanPayloadSchema.safeParse(row.payload);
  if (!parsed.success) throw new SuggestionError("This suggestion's data is no longer valid.");
  return parsed.data;
}

/** Reads a tasks suggestion's payload, or throws if it is not a valid list of tasks. */
export function tasksPayload(row: Pick<s.AiSuggestion, "kind" | "payload">): TasksPayload {
  if (row.kind !== ("tasks" satisfies SuggestionKind)) throw new SuggestionError("This suggestion is not a list of tasks.");
  const parsed = TasksPayloadSchema.safeParse(row.payload);
  if (!parsed.success) throw new SuggestionError("This suggestion's data is no longer valid.");
  return parsed.data;
}

/** Reads a day plan or reschedule payload. */
export function schedulePayload(row: Pick<s.AiSuggestion, "kind" | "payload">): SchedulePayload {
  if (row.kind !== "day_plan" && row.kind !== "reschedule") throw new SuggestionError("This suggestion is not a schedule change.");
  const parsed = SchedulePayloadSchema.safeParse(row.payload);
  if (!parsed.success) throw new SuggestionError("This suggestion's data is no longer valid.");
  return parsed.data;
}

export function habitCheckinPayload(row: Pick<s.AiSuggestion, "kind" | "payload">): HabitCheckinPayload {
  if (row.kind !== "habit_checkin") throw new SuggestionError("This suggestion is not a habit check-in.");
  const parsed = HabitCheckinPayloadSchema.safeParse(row.payload);
  if (!parsed.success) throw new SuggestionError("This suggestion's data is no longer valid.");
  return parsed.data;
}

export function lifestylePayload(row: Pick<s.AiSuggestion, "kind" | "payload">): LifestylePayload {
  if (row.kind !== "lifestyle") throw new SuggestionError("This suggestion is not a Lifestyle change.");
  const parsed = LifestylePayloadSchema.safeParse(row.payload);
  if (!parsed.success) throw new SuggestionError("This suggestion's data is no longer valid.");
  return parsed.data;
}

async function claimPending(tx: Executor, userId: string, id: string) {
  const [row] = await tx
    .select()
    .from(s.aiSuggestions)
    .where(and(eq(s.aiSuggestions.id, id), eq(s.aiSuggestions.userId, userId)))
    .for("update");
  if (!row) throw new SuggestionError("Suggestion not found.");
  if (row.status !== "pending") throw new SuggestionError(`This suggestion was already ${row.status}.`);
  return row;
}

export type AcceptResult =
  | { kind: "goal_plan"; rootId: string; goals: number; tasks: number }
  | { kind: "tasks"; taskIds: string[]; tasks: number }
  | { kind: "day_plan" | "reschedule"; taskIds: string[]; moved: number; date: string | null }
  | { kind: "habit_checkin"; habitId: string; date: string; done: boolean }
  | LifestyleResult;

/**
 * Applies a pending suggestion on the person's approval. `edited` replaces the stored goal plan
 * when the person changed it during review. Runs in one transaction: either the resources are
 * created and the suggestion is marked accepted, or nothing changes.
 */
export async function acceptSuggestion(userId: string, id: string, tz: string, edited?: ApplyPlan): Promise<AcceptResult> {
  return db().transaction(async (tx) => {
    const row = await claimPending(tx, userId, id);
    let result: AcceptResult;
    if (edited && row.kind !== "goal_plan") throw new SuggestionError("This suggestion is not a goal plan.");
    if (row.kind === "day_plan" || row.kind === "reschedule") {
      const payload = schedulePayload(row);
      const prefs = await getPreferences(userId);
      const taskIds: string[] = [];
      // Moves apply in order, so each overlap check sees the earlier moves in this plan.
      for (const m of payload.moves) taskIds.push((await moveTaskInTx(tx, userId, prefs, m)).id);
      result = { kind: row.kind, taskIds, moved: taskIds.length, date: payload.date };
    } else if (row.kind === "habit_checkin") {
      const p = habitCheckinPayload(row);
      const prefs = await getPreferences(userId);
      await logHabit(userId, p.habitId, p.date, p.value !== undefined ? { value: p.value } : { done: p.done }, todayIn(prefs.timezone), tx);
      result = { kind: "habit_checkin", habitId: p.habitId, date: p.date, done: p.done };
    } else if (row.kind === "lifestyle") {
      result = await applyLifestyle(userId, lifestylePayload(row), tx);
    } else if (row.kind === "tasks") {
      const { tasks } = tasksPayload(row);
      const taskIds: string[] = [];
      // Each insert checks overlaps against what is already saved, including earlier tasks in this batch.
      for (const t of tasks) {
        const created = await insertQuickTask(tx, userId, tz, t, { suggestionId: id });
        taskIds.push(created.id);
      }
      result = { kind: "tasks", taskIds, tasks: taskIds.length };
    } else {
      const plan = edited ? ApplyPlanSchema.parse(edited) : goalPlanPayload(row).plan;
      result = { kind: "goal_plan", ...(await applyPlan(userId, plan, tz, tx)) };
    }
    await tx
      .update(s.aiSuggestions)
      .set({ status: "accepted", decidedAt: new Date(), result: { ...result, edited: Boolean(edited) } })
      .where(eq(s.aiSuggestions.id, id));
    await audit(tx, userId, "suggestion", id, "suggestion.accepted", { kind: row.kind, edited: Boolean(edited) });
    return result;
  });
}

export async function dismissSuggestion(userId: string, id: string) {
  await db().transaction(async (tx) => {
    const row = await claimPending(tx, userId, id);
    await tx.update(s.aiSuggestions).set({ status: "dismissed", decidedAt: new Date() }).where(eq(s.aiSuggestions.id, id));
    await audit(tx, userId, "suggestion", id, "suggestion.dismissed", { kind: row.kind });
  });
}
