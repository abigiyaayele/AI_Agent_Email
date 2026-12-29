import { DateTime } from "luxon";
import { SHOP_AREA, type HouseholdArea, type RepeatUnit, type ShopCategory } from "@/lib/constants";
import { round2 } from "./money";
import { repeatDates, type Repeat } from "./repeat";

export type ChoreState = "done" | "overdue" | "today" | "upcoming" | "later";

/** Where a chore stands from its next due date. */
export function choreState(nextDue: string | null, today: string): ChoreState {
  if (!nextDue) return "done";
  if (nextDue < today) return "overdue";
  if (nextDue === today) return "today";
  const days = DateTime.fromISO(nextDue).diff(DateTime.fromISO(today), "days").days;
  return days <= 7 ? "upcoming" : "later";
}

/** Roughly how many times a repeat happens in a week (e.g. every 2 weeks = 0.5, Mon+Thu = 2). */
export function timesPerWeek(rule: { unit: RepeatUnit | null; every: number; weekdays?: number[] | null }): number {
  if (!rule.unit) return 0;
  const every = Math.max(1, rule.every);
  switch (rule.unit) {
    case "day":
      return 7 / every;
    case "week":
      return (rule.weekdays?.length || 1) / every;
    case "month":
      return 12 / 52 / every;
    case "year":
      return 1 / 52 / every;
  }
}

/** Expected occurrences of each chore between two dates, from its repeat (or its one due date). */
export function expectedBetween(chore: { repeat: Repeat | null; nextDue: string | null; startDate: string }, from: string, to: string) {
  if (!chore.repeat) return chore.startDate >= from && chore.startDate <= to ? 1 : 0;
  return repeatDates(chore.repeat, from, to, 400).length;
}

/**
 * Share chores fairly: heaviest first, each to whoever has the fewest weekly minutes so far.
 * `load` starts from minutes people already carry. Returns chore id → member id.
 */
export function fairSplit<C extends { id: string; minutesPerWeek: number }>(choresList: C[], members: { id: string; load?: number }[]) {
  const load = new Map(members.map((m) => [m.id, m.load ?? 0]));
  const out = new Map<string, string>();
  if (!members.length) return { assignment: out, load };
  for (const c of [...choresList].sort((a, b) => b.minutesPerWeek - a.minutesPerWeek)) {
    let best = members[0]!.id;
    for (const m of members) if ((load.get(m.id) ?? 0) < (load.get(best) ?? 0)) best = m.id;
    out.set(c.id, best);
    load.set(best, (load.get(best) ?? 0) + c.minutesPerWeek);
  }
  return { assignment: out, load };
}

// ---------------------------------------------------------------- shopping

export type ItemLike = { quantity: number; estimatedPrice: number | null; actualPrice: number | null; purchased: boolean; category: ShopCategory };

/** Prices are per line (the whole quantity), estimated and actual. */
export function listTotals(items: ItemLike[]) {
  let estimated = 0;
  let actual = 0;
  let bought = 0;
  for (const i of items) {
    estimated += i.estimatedPrice ?? 0;
    if (i.purchased) {
      bought++;
      actual += i.actualPrice ?? i.estimatedPrice ?? 0;
    }
  }
  return { estimated: round2(estimated), actual: round2(actual), bought, count: items.length, pct: items.length ? Math.round((bought / items.length) * 100) : 0 };
}

/** What purchased items cost per budget area (groceries, cleaning, maintenance). */
export function spendByArea(items: ItemLike[]): Record<HouseholdArea, number> {
  const out: Record<HouseholdArea, number> = { groceries: 0, cleaning: 0, maintenance: 0 };
  for (const i of items) {
    if (!i.purchased) continue;
    out[SHOP_AREA[i.category]] = round2(out[SHOP_AREA[i.category]] + (i.actualPrice ?? i.estimatedPrice ?? 0));
  }
  return out;
}

/** The area that most of a list's money went to. */
export function mainArea(items: ItemLike[]): HouseholdArea {
  const s = spendByArea(items);
  return (Object.entries(s) as [HouseholdArea, number][]).sort((a, b) => b[1] - a[1])[0]![0];
}

// ---------------------------------------------------------------- inventory

export type StockState = "out" | "low" | "ok";

export function stockState(quantity: number, min: number): StockState {
  if (quantity <= 0) return "out";
  if (quantity <= min) return "low";
  return "ok";
}

/** When an item should next be bought: from its usual purchase frequency, or now when it's low. */
export function replenishDate(item: { quantity: number; minQuantity: number; repeatUnit: RepeatUnit | null; repeatEvery: number; lastPurchased: string | null }, today: string): string | null {
  if (stockState(item.quantity, item.minQuantity) !== "ok") return today;
  if (!item.repeatUnit || !item.lastPurchased) return null;
  const unit = { day: "days", week: "weeks", month: "months", year: "years" } as const;
  const d = DateTime.fromISO(item.lastPurchased).plus({ [unit[item.repeatUnit]]: Math.max(1, item.repeatEvery) }).toISODate()!;
  return d;
}
