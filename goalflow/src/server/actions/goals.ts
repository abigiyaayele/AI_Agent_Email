"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { GOAL_STATUSES } from "@/lib/constants";
import { generateBreakdown, type DraftPlan } from "@/lib/domain/breakdown";
import { todayIn } from "@/lib/domain/periods";
import { fieldErrors, formToObject, type ActionResult } from "@/lib/validation/common";
import {
  ApplyPlanSchema,
  BreakdownSchema,
  GoalSchema,
  ItemProgressSchema,
  ItemSchema,
  MilestoneSchema,
  PlanPreferencesSchema,
  ProgressUpdateSchema,
  type ApplyPlan,
  type PlanPreferences,
} from "@/lib/validation/goal";
import { addItem, deleteItem, recalculatePlan, setItemFinished, setItemProgress, updateItem, type RecalcResult } from "@/server/services/plan";
import { requireAuth } from "@/server/auth/session";
import { refinePlanWithAi } from "@/server/ai/planning";
import { acceptSuggestion, createSuggestion, dismissSuggestion, draftToApplyPlan, SuggestionError } from "@/server/services/suggestions";
import {
  addMilestone,
  createGoal,
  deleteGoal,
  deleteMilestone,
  GoalError,
  recordProgress,
  setGoalStatus,
  toggleMilestone,
  updateGoal,
} from "@/server/services/goals";

const id = z.string().uuid();

function goalError(err: unknown): ActionResult {
  if (err instanceof SuggestionError) return { ok: false, error: err.message };
  if (err instanceof GoalError) return { ok: false, error: err.message, fieldErrors: err.field ? { [err.field]: err.message } : undefined };
  if (err instanceof Error && /cycle|own parent|another user/.test(err.message)) return { ok: false, error: err.message };
  throw err;
}

export async function createGoalAction(_prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = GoalSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  let goalId: string;
  try {
    goalId = (await createGoal(user.id, parsed.data)).id;
  } catch (err) {
    return goalError(err);
  }
  revalidatePath("/goals");
  redirect(`/goals/${goalId}`);
}

export async function updateGoalAction(goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = GoalSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await updateGoal(user.id, id.parse(goalId), parsed.data);
  } catch (err) {
    return goalError(err);
  }
  revalidatePath("/goals", "layout");
  return { ok: true, message: "Goal saved." };
}

export async function setGoalStatusAction(goalId: string, status: string) {
  const { user } = await requireAuth();
  await setGoalStatus(user.id, id.parse(goalId), z.enum(GOAL_STATUSES).parse(status));
  revalidatePath("/goals", "layout");
}

export async function deleteGoalAction(goalId: string, mode: "reparent" | "cascade") {
  const { user } = await requireAuth();
  await deleteGoal(user.id, id.parse(goalId), z.enum(["reparent", "cascade"]).parse(mode));
  revalidatePath("/goals", "layout");
  redirect("/goals");
}

export async function recordProgressAction(goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = ProgressUpdateSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Enter a valid number.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await recordProgress(user.id, id.parse(goalId), parsed.data.value, parsed.data.note);
  } catch (err) {
    return goalError(err);
  }
  revalidatePath("/goals", "layout");
  return { ok: true, message: "Progress recorded." };
}

export async function addMilestoneAction(goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = MilestoneSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await addMilestone(user.id, id.parse(goalId), parsed.data);
  } catch (err) {
    return goalError(err);
  }
  revalidatePath(`/goals/${goalId}`);
  return { ok: true, message: "Milestone added." };
}

export async function toggleMilestoneAction(milestoneId: string, done: boolean) {
  const { user } = await requireAuth();
  await toggleMilestone(user.id, id.parse(milestoneId), done);
  revalidatePath("/goals", "layout");
}

export async function deleteMilestoneAction(milestoneId: string) {
  const { user } = await requireAuth();
  await deleteMilestone(user.id, id.parse(milestoneId));
  revalidatePath("/goals", "layout");
}

export type DraftResult = ActionResult<{ plan: DraftPlan; source: "rules" | "ai"; notes: string[]; suggestionId: string }>;

/**
 * Build a proposed plan and save it as a pending suggestion. No goals or tasks are created
 * until the person approves it (here or from the Suggestions page).
 */
export async function draftPlanAction(input: unknown, replacesSuggestionId?: string): Promise<DraftResult> {
  const { user, prefs } = await requireAuth();
  const parsed = BreakdownSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const today = todayIn(prefs.timezone);
  const d = parsed.data;
  const outcome = d.outcome || d.title;
  const base = generateBreakdown({ ...d, outcome, activeDays: d.activeDays.length ? d.activeDays : null }, prefs, today);
  const drafted: { plan: DraftPlan; source: "rules" | "ai"; notes: string[] } = d.useAi
    ? await refinePlanWithAi({ ...d, outcome }, base, prefs, today)
    : { plan: base, source: "rules", notes: [] };
  const description = [d.outcome, d.description].filter(Boolean).join("\n\n");
  const settings: PlanPreferences = {
    sizeUnit: d.sizeUnit,
    sessionMinutes: d.sessionMinutes,
    activeDays: d.activeDays,
    finishBy: d.finishBy,
    sizePerDay: d.sizePerDay,
    weeksForMonths: d.weeksForMonths,
    includeHalves: d.includeHalves,
    dailyAction: d.dailyAction,
    estimatedHours: d.estimatedHours,
  };
  const suggestion = await createSuggestion(user.id, {
    kind: "goal_plan",
    title: d.title,
    source: drafted.source,
    payload: {
      plan: draftToApplyPlan(drafted.plan, d.category, description, settings),
      workload: drafted.plan.workload,
      notes: drafted.notes,
      summary: drafted.plan.summary,
      warnings: drafted.plan.warnings,
    },
  });
  // Regenerating in the wizard replaces the earlier draft instead of piling up pending ones.
  if (replacesSuggestionId && id.safeParse(replacesSuggestionId).success) {
    await dismissSuggestion(user.id, replacesSuggestionId).catch((err) => {
      if (!(err instanceof SuggestionError)) throw err;
    });
  }
  revalidatePath("/suggestions");
  return { ok: true, data: { ...drafted, suggestionId: suggestion.id } };
}

/** Approve a drafted plan, with the person's edits, by accepting its suggestion. */
export async function applyPlanAction(suggestionId: string, plan: ApplyPlan): Promise<ActionResult<{ rootId: string }>> {
  const { user, prefs } = await requireAuth();
  if (!id.safeParse(suggestionId).success) return { ok: false, error: "This plan is missing its suggestion. Generate it again." };
  const parsed = ApplyPlanSchema.safeParse(plan);
  if (!parsed.success) return { ok: false, error: "The plan has invalid entries.", fieldErrors: fieldErrors(parsed.error) };
  try {
    const res = await acceptSuggestion(user.id, suggestionId, prefs.timezone, parsed.data);
    if (res.kind !== "goal_plan") return { ok: false, error: "This suggestion is not a goal plan." };
    revalidatePath("/goals", "layout");
    revalidatePath("/suggestions");
    return { ok: true, data: { rootId: res.rootId }, message: `Created ${res.goals} goals and ${res.tasks} tasks.` };
  } catch (err) {
    return goalError(err) as ActionResult<{ rootId: string }>;
  }
}

// ---- items (e.g. the books of a reading goal)

export async function addItemAction(goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = ItemSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await addItem(user.id, id.parse(goalId), parsed.data);
  } catch (err) {
    return goalError(err);
  }
  revalidatePath("/goals", "layout");
  return { ok: true, message: "Added." };
}

export async function updateItemAction(itemId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = ItemSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await updateItem(user.id, id.parse(itemId), parsed.data);
  } catch (err) {
    return goalError(err);
  }
  revalidatePath("/goals", "layout");
  return { ok: true, message: "Saved." };
}

export async function setItemProgressAction(itemId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = ItemProgressSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Enter 0 or more.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await setItemProgress(user.id, id.parse(itemId), parsed.data.progress);
  } catch (err) {
    return goalError(err);
  }
  revalidatePath("/goals", "layout");
  return { ok: true, message: "Saved." };
}

export async function setItemFinishedAction(itemId: string, finished: boolean) {
  const { user } = await requireAuth();
  await setItemFinished(user.id, id.parse(itemId), z.boolean().parse(finished));
  revalidatePath("/goals", "layout");
}

export async function deleteItemAction(itemId: string) {
  const { user } = await requireAuth();
  await deleteItem(user.id, id.parse(itemId));
  revalidatePath("/goals", "layout");
}

/** Preview (dryRun) or apply a recalculation of a planned goal from today. */
export async function recalculatePlanAction(goalId: string, changes: unknown, dryRun: boolean): Promise<ActionResult<RecalcResult>> {
  const { user, prefs } = await requireAuth();
  const parsed = PlanPreferencesSchema.partial().safeParse(changes ?? {});
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    const res = await recalculatePlan(user.id, id.parse(goalId), prefs, todayIn(prefs.timezone), parsed.data, { dryRun: Boolean(dryRun) });
    if (!dryRun) revalidatePath("/goals", "layout");
    return { ok: true, data: res, message: dryRun ? undefined : "Plan recalculated." };
  } catch (err) {
    return goalError(err) as ActionResult<RecalcResult>;
  }
}
