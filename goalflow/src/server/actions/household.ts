"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CHORE_PRESETS } from "@/lib/constants";
import { todayIn } from "@/lib/domain/periods";
import { fieldErrors, formToObject, type ActionResult } from "@/lib/validation/common";
import { ChoreSchema, HouseholdSchema, InventorySchema, MemberSchema, ShoppingItemSchema, ShoppingListSchema } from "@/lib/validation/household";
import { requireAuth } from "@/server/auth/session";
import * as hh from "@/server/services/household";

const id = z.string().uuid();
const INVALID = "Please fix the highlighted fields.";

function fail(err: unknown): Extract<ActionResult, { ok: false }> {
  if (err instanceof hh.HouseholdError) return { ok: false, error: err.message, fieldErrors: err.field ? { [err.field]: err.message } : undefined };
  throw err;
}

function revalidate() {
  revalidatePath("/lifestyle", "layout");
  revalidatePath("/today");
  revalidatePath("/dashboard");
}

async function run(fn: () => Promise<unknown>, message: string): Promise<ActionResult> {
  try {
    await fn();
  } catch (err) {
    return fail(err);
  }
  revalidate();
  return { ok: true, message };
}

async function runData<T>(fn: () => Promise<T>, message: string): Promise<ActionResult<T>> {
  let data: T;
  try {
    data = await fn();
  } catch (err) {
    return fail(err);
  }
  revalidate();
  return { ok: true, message, data };
}

async function ctx() {
  const { user, prefs } = await requireAuth();
  return { userId: user.id, name: user.name, today: todayIn(prefs.timezone) };
}

// ---------------------------------------------------------------- household and people

export async function createHouseholdAction(_p: unknown, fd: FormData): Promise<ActionResult> {
  const c = await ctx();
  const parsed = HouseholdSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => hh.createHousehold(c.userId, parsed.data, c.name.split(" ")[0] ?? ""), "Your household is ready.");
}

export async function updateHouseholdAction(_p: unknown, fd: FormData): Promise<ActionResult> {
  const c = await ctx();
  const parsed = HouseholdSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => hh.updateHousehold(c.userId, parsed.data), "Saved.");
}

export async function savePersonAction(memberId: string | null, _p: unknown, fd: FormData): Promise<ActionResult> {
  const c = await ctx();
  const parsed = MemberSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => (memberId ? hh.updatePerson(c.userId, id.parse(memberId), parsed.data) : hh.addPerson(c.userId, parsed.data)), memberId ? "Saved." : "Added.");
}

export async function removePersonAction(memberId: string): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.removePerson(c.userId, id.parse(memberId)), "Removed.");
}

export async function leaveHouseholdAction(): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.leaveHousehold(c.userId), "You left the household.");
}

export async function createInviteAction(): Promise<ActionResult<{ token: string }>> {
  const c = await ctx();
  return runData(async () => ({ token: await hh.createInvite(c.userId) }), "Invite link ready.");
}

export async function revokeInvitesAction(): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.revokeInvites(c.userId), "Old links no longer work.");
}

export async function acceptInviteAction(token: string): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.acceptInvite(c.userId, z.string().min(10).max(100).parse(token), c.name.split(" ")[0] ?? ""), "Welcome home!");
}

// ---------------------------------------------------------------- chores

export async function saveChoreAction(choreId: string | null, _p: unknown, fd: FormData): Promise<ActionResult> {
  const c = await ctx();
  const parsed = ChoreSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => (choreId ? hh.updateChore(c.userId, id.parse(choreId), parsed.data) : hh.createChore(c.userId, parsed.data)), choreId ? "Chore saved." : "Chore added.");
}

/** Add several of the ready-made chores at once, starting today. */
export async function addPresetChoresAction(titles: string[]): Promise<ActionResult> {
  const c = await ctx();
  const picked = CHORE_PRESETS.filter((p) => titles.includes(p.title));
  if (!picked.length) return { ok: false, error: "Pick at least one chore." };
  const inputs = picked.map((p) =>
    ChoreSchema.parse({ title: p.title, category: p.category, estimatedMinutes: p.minutes, startDate: c.today, repeatUnit: p.unit, repeatEvery: p.every, weekdays: p.weekdays ?? [] }),
  );
  return run(() => hh.createChores(c.userId, inputs), `Added ${inputs.length} chore${inputs.length === 1 ? "" : "s"}.`);
}

export async function completeChoreAction(choreId: string, skip = false): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.completeChore(c.userId, id.parse(choreId), c.today, { skip }), skip ? "Skipped this time." : "Done!");
}

export async function undoChoreAction(choreId: string): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.undoChore(c.userId, id.parse(choreId)), "Undone.");
}

export async function assignChoreAction(choreId: string, memberId: string | null): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.assignChore(c.userId, id.parse(choreId), memberId ? id.parse(memberId) : null), "Saved.");
}

export async function archiveChoreAction(choreId: string, archived: boolean): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.setChoreArchived(c.userId, id.parse(choreId), archived), archived ? "Paused." : "Restored.");
}

export async function deleteChoreAction(choreId: string): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.deleteChore(c.userId, id.parse(choreId)), "Deleted.");
}

export async function splitChoresAction(memberIds: string[]): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.splitChoresFairly(c.userId, z.array(z.string().uuid()).parse(memberIds)), "Chores shared out fairly.");
}

// ---------------------------------------------------------------- shopping

export async function saveListAction(listId: string | null, _p: unknown, fd: FormData): Promise<ActionResult<{ id?: string }>> {
  const c = await ctx();
  const parsed = ShoppingListSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return runData(async () => (listId ? (await hh.updateShoppingList(c.userId, id.parse(listId), parsed.data), { id: listId }) : { id: (await hh.createShoppingList(c.userId, parsed.data)).id }), listId ? "Saved." : "List created.");
}

export async function saveTemplateAction(listId: string, _p: unknown, fd: FormData): Promise<ActionResult> {
  const c = await ctx();
  const parsed = ShoppingListSchema.safeParse({ ...formToObject(fd), isTemplate: "on" });
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => hh.saveAsTemplate(c.userId, id.parse(listId), parsed.data), "Template saved. New lists will be made on schedule.");
}

export async function deleteListAction(listId: string): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.deleteShoppingList(c.userId, id.parse(listId)), "Deleted.");
}

export async function saveItemAction(listId: string, itemId: string | null, _p: unknown, fd: FormData): Promise<ActionResult> {
  const c = await ctx();
  const parsed = ShoppingItemSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => (itemId ? hh.updateItem(c.userId, id.parse(itemId), parsed.data) : hh.addItem(c.userId, id.parse(listId), parsed.data)), itemId ? "Saved." : "Added.");
}

export async function setPurchasedAction(itemId: string, purchased: boolean, actualPrice?: number | null): Promise<ActionResult> {
  const c = await ctx();
  const price = actualPrice === undefined || actualPrice === null ? actualPrice : z.number().min(0).max(1e12).parse(actualPrice);
  return run(() => hh.setPurchased(c.userId, id.parse(itemId), purchased, c.today, price), purchased ? "Got it." : "Back on the list.");
}

export async function deleteItemAction(itemId: string): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.deleteItem(c.userId, id.parse(itemId)), "Removed.");
}

export async function completeListAction(listId: string, record: boolean): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.completeList(c.userId, id.parse(listId), c.today, { record }), record ? "Shopping done. The total is in Money & Budgeting." : "Shopping done.");
}

export async function reopenListAction(listId: string): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.reopenList(c.userId, id.parse(listId)), "Reopened.");
}

// ---------------------------------------------------------------- inventory

export async function saveInventoryAction(itemId: string | null, _p: unknown, fd: FormData): Promise<ActionResult> {
  const c = await ctx();
  const parsed = InventorySchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => (itemId ? hh.updateInventory(c.userId, id.parse(itemId), parsed.data) : hh.createInventory(c.userId, parsed.data)), itemId ? "Saved." : "Added.");
}

export async function adjustInventoryAction(itemId: string, delta: number): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.adjustInventory(c.userId, id.parse(itemId), z.number().min(-1e6).max(1e6).parse(delta)), "Updated.");
}

export async function deleteInventoryAction(itemId: string): Promise<ActionResult> {
  const c = await ctx();
  return run(() => hh.deleteInventory(c.userId, id.parse(itemId)), "Deleted.");
}

export async function restockAction(ids: string[] | "low"): Promise<ActionResult<{ added: number; listId: string | null }>> {
  const c = await ctx();
  const parsed = ids === "low" ? "low" : z.array(z.string().uuid()).max(200).parse(ids);
  return runData(() => hh.restockToList(c.userId, parsed, c.today), "Added to your shopping list.");
}


export async function trackChoreAsHabitAction(choreId: string): Promise<ActionResult> {
  const c = await ctx();
  const r = await run(() => hh.trackChoreAsHabit(c.userId, id.parse(choreId), c.today), "Now a habit. Ticking the chore off checks it in.");
  if (r.ok) revalidatePath("/habits");
  return r;
}
