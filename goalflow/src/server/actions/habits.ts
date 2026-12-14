"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { todayIn } from "@/lib/domain/periods";
import { fieldErrors, formToObject, type ActionResult } from "@/lib/validation/common";
import { CheckinSchema, HabitSchema } from "@/lib/validation/habit";
import { requireAuth } from "@/server/auth/session";
import { createHabit, deleteHabit, HabitError, setCheckin, setHabitArchived, updateHabit } from "@/server/services/habits";

const id = z.string().uuid();

function habitError(err: unknown): ActionResult {
  if (err instanceof HabitError) return { ok: false, error: err.message, fieldErrors: err.field ? { [err.field]: err.message } : undefined };
  throw err;
}

function revalidate() {
  revalidatePath("/habits", "layout");
  revalidatePath("/dashboard");
  revalidatePath("/today");
}

export async function createHabitAction(_prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = HabitSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await createHabit(user.id, parsed.data);
  } catch (err) {
    return habitError(err);
  }
  revalidate();
  return { ok: true, message: "Habit added." };
}

export async function updateHabitAction(habitId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = HabitSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: "Please fix the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  try {
    await updateHabit(user.id, id.parse(habitId), parsed.data);
  } catch (err) {
    return habitError(err);
  }
  revalidate();
  return { ok: true, message: "Habit saved." };
}

export async function setCheckinAction(input: { habitId: string; date: string; done: boolean }): Promise<ActionResult> {
  const { user, prefs } = await requireAuth();
  const parsed = CheckinSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid check-in." };
  try {
    await setCheckin(user.id, parsed.data.habitId, parsed.data.date, parsed.data.done, todayIn(prefs.timezone));
  } catch (err) {
    return habitError(err);
  }
  revalidate();
  return { ok: true };
}

export async function archiveHabitAction(habitId: string, archived: boolean) {
  const { user } = await requireAuth();
  await setHabitArchived(user.id, id.parse(habitId), archived);
  revalidate();
}

export async function deleteHabitAction(habitId: string) {
  const { user } = await requireAuth();
  await deleteHabit(user.id, id.parse(habitId));
  revalidate();
  redirect("/habits");
}
