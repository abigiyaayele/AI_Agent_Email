import { DateTime } from "luxon";
import { daysUntil, round2 } from "./money";

export type TripPhase = "upcoming" | "ongoing" | "done" | "cancelled";

export function tripPhase(t: { startDate: string; endDate: string; cancelledAt?: Date | string | null }, today: string): TripPhase {
  if (t.cancelledAt) return "cancelled";
  if (today < t.startDate) return "upcoming";
  if (today > t.endDate) return "done";
  return "ongoing";
}

/** Nights and days of a trip (a same-day trip is 1 day, 0 nights). */
export function tripLength(t: { startDate: string; endDate: string }) {
  const nights = Math.max(0, daysUntil(t.endDate, t.startDate));
  return { days: nights + 1, nights };
}

/** Every date of the trip, in order. */
export function tripDates(t: { startDate: string; endDate: string }, max = 60): string[] {
  const out: string[] = [];
  let d = DateTime.fromISO(t.startDate, { zone: "UTC" });
  const end = DateTime.fromISO(t.endDate, { zone: "UTC" });
  while (d <= end && out.length < max) {
    out.push(d.toISODate()!);
    d = d.plus({ days: 1 });
  }
  return out;
}

/** "In 12 days", "Tomorrow", "Day 2 of 5", "Ended 3 days ago". */
export function tripCountdown(t: { startDate: string; endDate: string; cancelledAt?: Date | string | null }, today: string): string {
  const phase = tripPhase(t, today);
  if (phase === "cancelled") return "Cancelled";
  if (phase === "ongoing") return `Day ${daysUntil(today, t.startDate) + 1} of ${tripLength(t).days}`;
  if (phase === "done") {
    const n = daysUntil(today, t.endDate);
    return n === 1 ? "Ended yesterday" : `Ended ${n} days ago`;
  }
  const n = daysUntil(t.startDate, today);
  return n === 1 ? "Tomorrow" : `In ${n} days`;
}

type ItemLike = { kind: string; done: boolean; cost: number | null };

/** How ready a trip is: packing and documents ticked off, and bookings confirmed. */
export function readiness(items: ItemLike[]) {
  const counted = items.filter((i) => i.kind === "pack" || i.kind === "doc" || i.kind === "booking");
  const done = counted.filter((i) => i.done).length;
  const by = (k: string) => {
    const xs = items.filter((i) => i.kind === k);
    return { done: xs.filter((i) => i.done).length, total: xs.length };
  };
  return { done, total: counted.length, pct: counted.length ? Math.round((done / counted.length) * 100) : 0, pack: by("pack"), doc: by("doc"), booking: by("booking") };
}

/**
 * The trip's money: the budget, what bookings and plans are expected to cost, and what has been
 * spent (expenses already converted to the trip currency; `unconverted` counts the rest).
 */
export function tripMoney(budget: number | null, items: ItemLike[], spent: number) {
  const planned = round2(items.filter((i) => i.kind === "booking" || i.kind === "plan").reduce((n, i) => n + (i.cost ?? 0), 0));
  const left = budget === null ? null : round2(budget - spent);
  const state = budget === null || budget <= 0 ? "none" : spent > budget ? "over" : spent >= budget * 0.8 ? "near" : "ok";
  return { budget, planned, spent: round2(spent), left, state: state as "none" | "ok" | "near" | "over", pct: budget ? Math.min(100, Math.round((spent / budget) * 100)) : 0 };
}

/**
 * A document that expires before it's needed. Passports are often required to be valid for six
 * months after you return, so they're checked against that date.
 */
export function documentWarning(doc: { category: string; expiresOn: string | null }, trip: { endDate: string }): "expired" | "soon" | null {
  if (!doc.expiresOn) return null;
  if (doc.expiresOn < trip.endDate) return "expired";
  const needed = doc.category === "passport" ? DateTime.fromISO(trip.endDate, { zone: "UTC" }).plus({ months: 6 }).toISODate()! : trip.endDate;
  return doc.expiresOn < needed ? "soon" : null;
}

/** A savings plan for a trip: how much a month from now until it starts. */
export function monthlyToSave(target: number, saved: number, today: string, startDate: string) {
  const months = Math.max(1, Math.ceil(DateTime.fromISO(startDate).diff(DateTime.fromISO(today), "months").months));
  return Math.max(0, Math.ceil((target - saved) / months));
}
