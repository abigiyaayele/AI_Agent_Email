"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/validation/common";
import { requireAuth } from "@/server/auth/session";
import { GoalError } from "@/server/services/goals";
import { HabitError } from "@/server/services/habits";
import { ConflictError, conflictMessage, TaskError } from "@/server/services/tasks";
import { acceptSuggestion, dismissSuggestion, SuggestionError } from "@/server/services/suggestions";
import { HouseholdError } from "@/server/services/household";
import { MoneyError } from "@/server/services/money";

const id = z.string().uuid();

function suggestionError(err: unknown, tz = "UTC"): ActionResult {
  if (err instanceof SuggestionError || err instanceof GoalError || err instanceof TaskError || err instanceof HabitError || err instanceof HouseholdError || err instanceof MoneyError) return { ok: false, error: err.message };
  if (err instanceof ConflictError) {
    const first = conflictMessage(err, tz)[0];
    return { ok: false, error: `Nothing was changed: a task overlaps “${first?.label ?? "another item"}”${first ? ` (${first.start}–${first.end})` : ""}. Dismiss it and ask again with another time.` };
  }
  throw err;
}

/** Accept a pending suggestion exactly as proposed. */
export async function acceptSuggestionAction(suggestionId: string): Promise<ActionResult<{ href: string }>> {
  const { user, prefs } = await requireAuth();
  if (!id.safeParse(suggestionId).success) return { ok: false, error: "Unknown suggestion." };
  try {
    const res = await acceptSuggestion(user.id, suggestionId, prefs.timezone);
    revalidatePath("/suggestions");
    revalidatePath("/assistant");
    if (res.kind === "tasks") {
      revalidatePath("/tasks");
      revalidatePath("/today");
      return { ok: true, data: { href: "/tasks" }, message: `Added ${res.tasks} task${res.tasks === 1 ? "" : "s"}.` };
    }
    if (res.kind === "day_plan" || res.kind === "reschedule") {
      revalidatePath("/tasks");
      revalidatePath("/today");
      revalidatePath("/calendar");
      return { ok: true, data: { href: res.date ? `/today?date=${res.date}` : "/calendar" }, message: `Moved ${res.moved} task${res.moved === 1 ? "" : "s"}.` };
    }
    if (res.kind === "habit_checkin") {
      revalidatePath("/habits", "layout");
      revalidatePath("/dashboard");
      revalidatePath("/today");
      return { ok: true, data: { href: `/habits/${res.habitId}` }, message: "Habit log saved." };
    }
    if (res.kind === "lifestyle") {
      revalidatePath("/lifestyle", "layout");
      revalidatePath("/today");
      revalidatePath("/calendar");
      const where = {
        money: ["/lifestyle/money/transactions", "Recorded in Money & Budgeting."],
        chore: ["/lifestyle/household/chores", "Chore added."],
        chores: ["/lifestyle/household/chores", "Chores added."],
        shopping: [`/lifestyle/household/shopping/${res.id}`, "Added to the shopping list."],
        budget: ["/lifestyle/money/budget", "Budget set for the month."],
        savings: ["/lifestyle/money/goals", "Savings goal created."],
        trip: [`/lifestyle/travel/trips/${res.id}`, "Trip planned."],
      } as const;
      const [href, message] = where[res.action];
      return { ok: true, data: { href }, message };
    }
    if (res.kind !== "goal_plan") throw new Error("unreachable");
    revalidatePath("/goals", "layout");
    return { ok: true, data: { href: `/goals/${res.rootId}` }, message: `Created ${res.goals} goals and ${res.tasks} tasks.` };
  } catch (err) {
    return suggestionError(err, prefs.timezone) as ActionResult<{ href: string }>;
  }
}

export async function dismissSuggestionAction(suggestionId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  if (!id.safeParse(suggestionId).success) return { ok: false, error: "Unknown suggestion." };
  try {
    await dismissSuggestion(user.id, suggestionId);
  } catch (err) {
    return suggestionError(err);
  }
  revalidatePath("/suggestions");
  return { ok: true, message: "Suggestion dismissed." };
}
