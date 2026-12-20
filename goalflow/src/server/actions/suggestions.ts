"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/validation/common";
import { requireAuth } from "@/server/auth/session";
import { GoalError } from "@/server/services/goals";
import { acceptSuggestion, dismissSuggestion, SuggestionError } from "@/server/services/suggestions";

const id = z.string().uuid();

function suggestionError(err: unknown): ActionResult {
  if (err instanceof SuggestionError || err instanceof GoalError) return { ok: false, error: err.message };
  throw err;
}

/** Accept a pending suggestion exactly as proposed. */
export async function acceptSuggestionAction(suggestionId: string): Promise<ActionResult<{ href: string }>> {
  const { user, prefs } = await requireAuth();
  if (!id.safeParse(suggestionId).success) return { ok: false, error: "Unknown suggestion." };
  try {
    const res = await acceptSuggestion(user.id, suggestionId, prefs.timezone);
    revalidatePath("/suggestions");
    revalidatePath("/goals", "layout");
    return { ok: true, data: { href: `/goals/${res.rootId}` }, message: `Created ${res.goals} goals and ${res.tasks} tasks.` };
  } catch (err) {
    return suggestionError(err) as ActionResult<{ href: string }>;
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
