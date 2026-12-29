"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DESTINATION_STATUSES } from "@/lib/constants";
import { todayIn } from "@/lib/domain/periods";
import { fieldErrors, formToObject, isoDate, type ActionResult } from "@/lib/validation/common";
import { DestinationSchema, TripExpenseSchema, TripItemSchema, TripSchema } from "@/lib/validation/travel";
import { requireAuth } from "@/server/auth/session";
import { MoneyError } from "@/server/services/money";
import * as tv from "@/server/services/travel";

const id = z.string().uuid();
const INVALID = "Please fix the highlighted fields.";

function fail(err: unknown): Extract<ActionResult, { ok: false }> {
  if (err instanceof tv.TravelError) return { ok: false, error: err.message, fieldErrors: err.field ? { [err.field]: err.message } : undefined };
  if (err instanceof MoneyError) return { ok: false, error: err.message };
  throw err;
}

async function runData<T>(fn: () => Promise<T>, message: string): Promise<ActionResult<T>> {
  let data: T;
  try {
    data = await fn();
  } catch (err) {
    return fail(err);
  }
  revalidatePath("/lifestyle", "layout");
  revalidatePath("/today");
  return { ok: true, message, data };
}

async function ctx() {
  const { user, prefs } = await requireAuth();
  return { userId: user.id, today: todayIn(prefs.timezone) };
}

function parse<S extends z.ZodTypeAny>(schema: S, fd: FormData): { ok: true; data: z.infer<S> } | Extract<ActionResult, { ok: false }> {
  const r = schema.safeParse(formToObject(fd));
  return r.success ? { ok: true, data: r.data } : { ok: false, error: INVALID, fieldErrors: fieldErrors(r.error) };
}

// ---------------------------------------------------------------- destinations

export async function saveDestinationAction(destId: string | null, _p: unknown, fd: FormData): Promise<ActionResult<unknown>> {
  const c = await ctx();
  const p = parse(DestinationSchema, fd);
  if (!p.ok) return p;
  return runData<unknown>(() => (destId ? tv.updateDestination(c.userId, id.parse(destId), p.data) : tv.createDestination(c.userId, p.data)), destId ? "Saved." : "Added to your travel list.");
}

export async function setDestinationStatusAction(destId: string, status: string): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.setDestinationStatus(c.userId, id.parse(destId), z.enum(DESTINATION_STATUSES).parse(status), c.today), "Updated.");
}

export async function deleteDestinationAction(destId: string): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.deleteDestination(c.userId, id.parse(destId)), "Deleted.");
}

export async function startSavingAction(kind: "destination" | "trip", targetId: string, _p: unknown, fd: FormData): Promise<ActionResult<unknown>> {
  const c = await ctx();
  const p = parse(z.object({ amount: z.coerce.number({ message: "Enter an amount" }).positive("Enter an amount").max(1e12), byDate: isoDate.optional().or(z.literal("")).transform((v) => v || null) }), fd);
  if (!p.ok) return p;
  return runData(() => tv.startSavingFor(c.userId, { kind: z.enum(["destination", "trip"]).parse(kind), id: id.parse(targetId) }, p.data, c.today), "Savings goal created in Money & Budgeting.");
}

// ---------------------------------------------------------------- trips

export async function saveTripAction(tripId: string | null, _p: unknown, fd: FormData): Promise<ActionResult<{ id: string }>> {
  const c = await ctx();
  const p = parse(TripSchema, fd);
  if (!p.ok) return p;
  const packing = fd.get("packing") === "on";
  return runData(async () => (tripId ? (await tv.updateTrip(c.userId, id.parse(tripId), p.data), { id: tripId }) : { id: (await tv.createTrip(c.userId, p.data, { packing })).id }), tripId ? "Saved." : "Trip created.");
}

export async function cancelTripAction(tripId: string, cancelled: boolean): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.setTripCancelled(c.userId, id.parse(tripId), cancelled), cancelled ? "Trip cancelled." : "Trip is back on.");
}

export async function deleteTripAction(tripId: string): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.deleteTrip(c.userId, id.parse(tripId)), "Trip deleted.");
}

export async function saveTripItemAction(tripId: string, itemId: string | null, _p: unknown, fd: FormData): Promise<ActionResult<unknown>> {
  const c = await ctx();
  const p = parse(TripItemSchema, fd);
  if (!p.ok) return p;
  return runData<unknown>(() => (itemId ? tv.updateTripItem(c.userId, id.parse(itemId), p.data) : tv.addTripItem(c.userId, id.parse(tripId), p.data)), itemId ? "Saved." : "Added.");
}

export async function setTripItemDoneAction(itemId: string, done: boolean): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.setTripItemDone(c.userId, id.parse(itemId), done), done ? "Done." : "Not done.");
}

export async function deleteTripItemAction(itemId: string): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.deleteTripItem(c.userId, id.parse(itemId)), "Removed.");
}

export async function addPackingPresetAction(tripId: string): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.addPackingPreset(c.userId, id.parse(tripId)), "Packing list added.");
}

export async function addTripExpenseAction(tripId: string, _p: unknown, fd: FormData): Promise<ActionResult<unknown>> {
  const c = await ctx();
  const p = parse(TripExpenseSchema, fd);
  if (!p.ok) return p;
  return runData(() => tv.addTripExpense(c.userId, id.parse(tripId), p.data), "Expense recorded in Money & Budgeting.");
}

// ---------------------------------------------------------------- travel friends

export async function createTripInviteAction(tripId: string): Promise<ActionResult<{ token: string }>> {
  const c = await ctx();
  return runData(async () => ({ token: await tv.createTripInvite(c.userId, id.parse(tripId)) }), "Invite link ready.");
}

export async function revokeTripInvitesAction(tripId: string): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.revokeTripInvites(c.userId, id.parse(tripId)), "Old links no longer work.");
}

export async function acceptTripInviteAction(token: string): Promise<ActionResult<{ tripId: string }>> {
  const c = await ctx();
  return runData(async () => ({ tripId: await tv.acceptTripInvite(c.userId, z.string().min(10).max(100).parse(token)) }), "You're on the trip!");
}

export async function leaveTripAction(tripId: string): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.leaveTrip(c.userId, id.parse(tripId)), "You left the trip.");
}

export async function removeTripFriendAction(tripId: string, friendId: string): Promise<ActionResult<unknown>> {
  const c = await ctx();
  return runData(() => tv.removeTripFriend(c.userId, id.parse(tripId), id.parse(friendId)), "Removed from the trip.");
}
