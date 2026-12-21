import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { SuggestionKind, SuggestionStatus } from "@/lib/constants";
import type { DraftPlan } from "@/lib/domain/breakdown";
import { PRIORITIES } from "@/lib/constants";
import { isoDate } from "@/lib/validation/common";
import { ApplyPlanSchema, type ApplyPlan } from "@/lib/validation/goal";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { audit } from "./audit";
import { applyPlan } from "./goals";
import { insertQuickTask } from "./tasks";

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
});
export type GoalPlanPayload = z.infer<typeof GoalPlanPayloadSchema>;

/** Turns a drafted breakdown into an apply-ready plan with every item included. */
export function draftToApplyPlan(draft: DraftPlan, category: ApplyPlan["category"], description: string): ApplyPlan {
  return {
    category,
    description,
    goals: draft.goals.map((g) => ({ ...g, include: true })),
    milestones: draft.milestones,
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

type NewSuggestion =
  | { kind: "goal_plan"; title: string; payload: GoalPlanPayload; source: "rules" | "ai" }
  | { kind: "tasks"; title: string; payload: TasksPayload; source: "rules" | "ai" };

export async function createSuggestion(userId: string, input: NewSuggestion, ex: Executor = db()) {
  const payload = input.kind === "goal_plan" ? GoalPlanPayloadSchema.parse(input.payload) : TasksPayloadSchema.parse(input.payload);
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
  const rows = await db()
    .select({ id: s.aiSuggestions.id })
    .from(s.aiSuggestions)
    .where(and(eq(s.aiSuggestions.userId, userId), eq(s.aiSuggestions.status, "pending")));
  return rows.length;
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
  | { kind: "tasks"; taskIds: string[]; tasks: number };

/**
 * Applies a pending suggestion on the person's approval. `edited` replaces the stored goal plan
 * when the person changed it during review. Runs in one transaction: either the resources are
 * created and the suggestion is marked accepted, or nothing changes.
 */
export async function acceptSuggestion(userId: string, id: string, tz: string, edited?: ApplyPlan): Promise<AcceptResult> {
  return db().transaction(async (tx) => {
    const row = await claimPending(tx, userId, id);
    let result: AcceptResult;
    if (row.kind === "tasks") {
      if (edited) throw new SuggestionError("This suggestion is not a goal plan.");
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
