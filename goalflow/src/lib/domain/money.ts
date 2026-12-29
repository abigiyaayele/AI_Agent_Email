import { DateTime } from "luxon";
import { BUDGET_METHOD_SPLIT, BUDGET_WARN_AT, type BudgetBucket, type BudgetMethod, type Currency } from "@/lib/constants";

/**
 * Exchange rates: how much one unit of each currency is worth in the person's main currency.
 * The main currency itself is always 1. A currency without a rate can't be added to totals.
 */
export type Rates = Partial<Record<string, number>>;

export function rateFor(currency: string, base: string, rates: Rates): number | null {
  if (currency === base) return 1;
  const r = rates[currency];
  return r && r > 0 && Number.isFinite(r) ? r : null;
}

/** `amount` in `currency` expressed in the main currency, or null when there is no rate for it. */
export function toBase(amount: number, currency: string, base: string, rates: Rates): number | null {
  const r = rateFor(currency, base, rates);
  return r === null ? null : round2(amount * r);
}

export function round2(n: number) {
  return Math.round(n * 100) / 100;
}

const SYMBOL: Partial<Record<Currency, string>> = { USD: "$", EUR: "€", GBP: "£" };

/** "12,500 ETB", "$1,250.50". Whole amounts drop the cents. */
export function formatMoney(amount: number, currency: string, opts: { compact?: boolean; sign?: boolean } = {}): string {
  const abs = Math.abs(amount);
  const whole = Math.abs(abs - Math.round(abs)) < 0.005;
  const num = opts.compact && abs >= 10000
    ? new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(abs)
    : new Intl.NumberFormat("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(abs);
  const sign = amount < 0 ? "−" : opts.sign && amount > 0 ? "+" : "";
  const sym = SYMBOL[currency as Currency];
  return sym ? `${sign}${sym}${num}` : `${sign}${num} ${currency}`;
}

// ---------------------------------------------------------------- periods

export type MoneyView = "day" | "week" | "month" | "year";

/** First and last date (inclusive) of the day, week, month or year containing `date`. */
export function viewRange(view: MoneyView, date: string, weekStartsOn = 1): { from: string; to: string; label: string } {
  const d = DateTime.fromISO(date, { zone: "UTC" });
  if (view === "day") return { from: date, to: date, label: d.toFormat("cccc, d LLL yyyy") };
  if (view === "week") {
    const s = d.minus({ days: (d.weekday - weekStartsOn + 7) % 7 });
    const e = s.plus({ days: 6 });
    return { from: s.toISODate()!, to: e.toISODate()!, label: `${s.toFormat("d LLL")} – ${e.toFormat("d LLL yyyy")}` };
  }
  if (view === "month") return { from: d.startOf("month").toISODate()!, to: d.endOf("month").toISODate()!, label: d.toFormat("LLLL yyyy") };
  return { from: d.startOf("year").toISODate()!, to: d.endOf("year").toISODate()!, label: d.toFormat("yyyy") };
}

export function shiftView(view: MoneyView, date: string, steps: number): string {
  const d = DateTime.fromISO(date, { zone: "UTC" });
  const unit = view === "day" ? { days: steps } : view === "week" ? { weeks: steps } : view === "month" ? { months: steps } : { years: steps };
  return d.plus(unit).toISODate()!;
}

/** "2027-03" for any date in March 2027. */
export function monthKey(date: string) {
  return date.slice(0, 7);
}

export function monthStart(date: string) {
  return `${date.slice(0, 7)}-01`;
}

export function addMonths(month: string, n: number) {
  return DateTime.fromISO(monthStart(month), { zone: "UTC" }).plus({ months: n }).toISODate()!;
}

// ---------------------------------------------------------------- budgets

/** Planned amount for each bucket under a method, from the monthly income. */
export function bucketTargets(method: BudgetMethod, income: number, custom: Partial<Record<BudgetBucket, number>> | null): Record<BudgetBucket, number> | null {
  if (method === "none") return null;
  const split = method === "custom" ? { needs: custom?.needs ?? 0, wants: custom?.wants ?? 0, savings: custom?.savings ?? 0 } : BUDGET_METHOD_SPLIT[method];
  return {
    needs: round2((income * split.needs) / 100),
    wants: round2((income * split.wants) / 100),
    savings: round2((income * split.savings) / 100),
  };
}

export type BudgetState = "none" | "ok" | "near" | "over";

export function budgetState(spent: number, limit: number | null): BudgetState {
  if (!limit || limit <= 0) return "none";
  if (spent > limit) return "over";
  if (spent >= limit * BUDGET_WARN_AT) return "near";
  return "ok";
}

/**
 * What a category may spend this month: its limit plus, when carry-over is on, what was left of
 * last month's limit (never negative: overspending isn't taken from next month).
 */
export function availableThisMonth(limit: number, carry: boolean, lastLimit: number | null, lastSpent: number) {
  const carried = carry && lastLimit ? Math.max(0, round2(lastLimit - lastSpent)) : 0;
  return { carried, available: round2(limit + carried) };
}

// ---------------------------------------------------------------- savings goals

/** Share saved (0–100), what is left, and how much a month it takes to reach the target in time. */
export function savingsProgress(target: number, saved: number, targetDate: string | null, today: string) {
  const pct = target > 0 ? Math.max(0, Math.min(100, (saved / target) * 100)) : 0;
  const left = Math.max(0, round2(target - saved));
  let monthsLeft: number | null = null;
  let neededPerMonth: number | null = null;
  if (targetDate) {
    const a = DateTime.fromISO(today, { zone: "UTC" });
    const b = DateTime.fromISO(targetDate, { zone: "UTC" });
    // Count the current month, so a goal due at the end of this month needs everything now.
    monthsLeft = Math.max(0, Math.round(b.diff(a.startOf("month"), "months").months));
    neededPerMonth = left === 0 ? 0 : Math.ceil(left / Math.max(1, monthsLeft));
  }
  return { pct: Math.round(pct * 10) / 10, left, monthsLeft, neededPerMonth };
}

/** When the goal is reached at `monthly` a month, or null if nothing is set aside. */
export function projectedFinish(target: number, saved: number, monthly: number | null, today: string): string | null {
  const left = target - saved;
  if (left <= 0) return today;
  if (!monthly || monthly <= 0) return null;
  return DateTime.fromISO(today, { zone: "UTC" }).plus({ months: Math.ceil(left / monthly) }).toISODate()!;
}

// ---------------------------------------------------------------- bills

export type BillStatus = "paid" | "overdue" | "due_soon" | "upcoming";

/** A bill's state from its next due date: overdue, due within `soonDays`, or later. */
export function billStatus(nextDue: string | null, today: string, soonDays = 7): BillStatus {
  if (!nextDue) return "paid";
  if (nextDue < today) return "overdue";
  const days = DateTime.fromISO(nextDue, { zone: "UTC" }).diff(DateTime.fromISO(today, { zone: "UTC" }), "days").days;
  return days <= soonDays ? "due_soon" : "upcoming";
}

export function daysUntil(date: string, today: string) {
  return Math.round(DateTime.fromISO(date, { zone: "UTC" }).diff(DateTime.fromISO(today, { zone: "UTC" }), "days").days);
}

export function dueLabel(date: string, today: string) {
  const n = daysUntil(date, today);
  if (n === 0) return "Due today";
  if (n === 1) return "Due tomorrow";
  if (n === -1) return "1 day overdue";
  if (n < 0) return `${-n} days overdue`;
  return `In ${n} days`;
}

// ---------------------------------------------------------------- summaries

export type TxnLike = { kind: "income" | "expense"; amount: number; currency: string; date: string; categoryId: string | null };

/** Totals in the main currency; amounts in currencies without a rate are counted separately. */
export function totals(txns: TxnLike[], base: string, rates: Rates) {
  let income = 0;
  let expense = 0;
  const unconverted: Record<string, number> = {};
  for (const t of txns) {
    const v = toBase(t.amount, t.currency, base, rates);
    if (v === null) {
      unconverted[t.currency] = round2((unconverted[t.currency] ?? 0) + (t.kind === "income" ? t.amount : -t.amount));
      continue;
    }
    if (t.kind === "income") income += v;
    else expense += v;
  }
  return { income: round2(income), expense: round2(expense), net: round2(income - expense), unconverted };
}

/** Expense per category in the main currency, biggest first. */
export function byCategory(txns: TxnLike[], base: string, rates: Rates, kind: "income" | "expense" = "expense") {
  const m = new Map<string | null, number>();
  for (const t of txns) {
    if (t.kind !== kind) continue;
    const v = toBase(t.amount, t.currency, base, rates);
    if (v === null) continue;
    m.set(t.categoryId, (m.get(t.categoryId) ?? 0) + v);
  }
  return [...m.entries()].map(([categoryId, total]) => ({ categoryId, total: round2(total) })).sort((a, b) => b.total - a.total);
}

/** Income and spending per month for the `n` months ending with `lastMonth` (a date in it). */
export function monthlyTrend(txns: TxnLike[], lastMonth: string, n: number, base: string, rates: Rates) {
  const out: { month: string; label: string; income: number; expense: number }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const m = addMonths(lastMonth, -i);
    out.push({ month: monthKey(m), label: DateTime.fromISO(m, { zone: "UTC" }).toFormat("LLL"), income: 0, expense: 0 });
  }
  const idx = new Map(out.map((r, i) => [r.month, i]));
  for (const t of txns) {
    const i = idx.get(monthKey(t.date));
    if (i === undefined) continue;
    const v = toBase(t.amount, t.currency, base, rates);
    if (v === null) continue;
    if (t.kind === "income") out[i]!.income = round2(out[i]!.income + v);
    else out[i]!.expense = round2(out[i]!.expense + v);
  }
  return out;
}

/** Spending per day across a range, for the "spending this month" chart. */
export function dailySpending(txns: TxnLike[], from: string, to: string, base: string, rates: Rates) {
  const out: { date: string; label: string; expense: number }[] = [];
  for (let d = DateTime.fromISO(from, { zone: "UTC" }); d.toISODate()! <= to; d = d.plus({ days: 1 })) {
    out.push({ date: d.toISODate()!, label: d.toFormat("d"), expense: 0 });
  }
  const idx = new Map(out.map((r, i) => [r.date, i]));
  for (const t of txns) {
    if (t.kind !== "expense") continue;
    const i = idx.get(t.date);
    const v = toBase(t.amount, t.currency, base, rates);
    if (i === undefined || v === null) continue;
    out[i]!.expense = round2(out[i]!.expense + v);
  }
  return out;
}
