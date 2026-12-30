import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { cache } from "react";
import { DEFAULT_MONEY_CATEGORIES, type TxnKind } from "@/lib/constants";
import {
  addMonths,
  availableThisMonth,
  billStatus,
  bucketTargets,
  budgetState,
  byCategory,
  dailySpending,
  formatMoney,
  monthStart,
  monthlyTrend,
  round2,
  savingsProgress,
  toBase,
  totals,
  type Rates,
} from "@/lib/domain/money";
import { firstDateFrom, nextDate, repeatDates, type Repeat } from "@/lib/domain/repeat";
import { todayIn } from "@/lib/domain/periods";
import type { BillInput, CategoryInput, MoneySettingsInput, SavingsGoalInput, TransactionInput } from "@/lib/validation/money";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { deliverNotification } from "@/server/notifications/deliver";
import { audit } from "./audit";
import { snapshotGoal } from "./goals";

export class MoneyError extends Error {
  constructor(
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- settings and categories

/**
 * The person's money settings, creating them (with the starter categories) the first time.
 * Safe to call from several requests at once: inserts ignore rows that already exist.
 */
export async function moneySetup(userId: string, ex?: Executor) {
  return ex ? loadMoneySetup(userId, ex) : moneySetupThisRequest(userId);
}

/** Several parts of a page read the settings while rendering; look them up once per request. */
const moneySetupThisRequest = cache((userId: string) => loadMoneySetup(userId, db()));

async function loadMoneySetup(userId: string, ex: Executor) {
  const [found] = await ex.select().from(s.moneySettings).where(eq(s.moneySettings.userId, userId));
  if (found) return found;
  return db().transaction(async (tx) => {
    await tx.insert(s.moneySettings).values({ userId }).onConflictDoNothing();
    await tx
      .insert(s.moneyCategories)
      .values(DEFAULT_MONEY_CATEGORIES.map((c, i) => ({ userId, ...c, sortOrder: i })))
      .onConflictDoNothing();
    const [row] = await tx.select().from(s.moneySettings).where(eq(s.moneySettings.userId, userId));
    return row!;
  });
}

export async function saveMoneySettings(userId: string, input: MoneySettingsInput) {
  await moneySetup(userId);
  const [row] = await db()
    .update(s.moneySettings)
    .set({ ...input, updatedAt: new Date() })
    .where(eq(s.moneySettings.userId, userId))
    .returning();
  return row!;
}

export async function listCategories(userId: string, opts: { archived?: boolean } = {}) {
  return db()
    .select()
    .from(s.moneyCategories)
    .where(and(eq(s.moneyCategories.userId, userId), opts.archived ? undefined : isNull(s.moneyCategories.archivedAt)))
    .orderBy(asc(s.moneyCategories.kind), asc(s.moneyCategories.sortOrder), asc(s.moneyCategories.name));
}

function isUniqueViolation(err: unknown) {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

export async function createCategory(userId: string, input: CategoryInput) {
  await moneySetup(userId);
  try {
    const [max] = await db()
      .select({ n: sql<number>`coalesce(max(${s.moneyCategories.sortOrder}), 0)::int` })
      .from(s.moneyCategories)
      .where(eq(s.moneyCategories.userId, userId));
    const [c] = await db()
      .insert(s.moneyCategories)
      .values({ userId, ...input, bucket: input.kind === "income" ? null : (input.bucket ?? "wants"), sortOrder: (max?.n ?? 0) + 1 })
      .returning();
    return c!;
  } catch (err) {
    if (isUniqueViolation(err)) throw new MoneyError("You already have a category with that name.", "name");
    throw err;
  }
}

export async function updateCategory(userId: string, id: string, input: Omit<CategoryInput, "kind">) {
  try {
    const [c] = await db()
      .update(s.moneyCategories)
      .set({ name: input.name, emoji: input.emoji, color: input.color, bucket: input.bucket })
      .where(and(eq(s.moneyCategories.id, id), eq(s.moneyCategories.userId, userId)))
      .returning();
    if (!c) throw new MoneyError("Category not found.");
    if (c.kind === "income" && c.bucket) await db().update(s.moneyCategories).set({ bucket: null }).where(eq(s.moneyCategories.id, id));
    return c;
  } catch (err) {
    if (isUniqueViolation(err)) throw new MoneyError("You already have a category with that name.", "name");
    throw err;
  }
}

/** Hide a category from pickers. Its transactions keep it, and it can be shown again. */
export async function setCategoryArchived(userId: string, id: string, archived: boolean) {
  const [c] = await db()
    .update(s.moneyCategories)
    .set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(s.moneyCategories.id, id), eq(s.moneyCategories.userId, userId)))
    .returning();
  if (!c) throw new MoneyError("Category not found.");
}

async function assertCategory(ex: Executor, userId: string, categoryId: string | null, kind: TxnKind) {
  if (!categoryId) return;
  const [c] = await ex
    .select({ kind: s.moneyCategories.kind })
    .from(s.moneyCategories)
    .where(and(eq(s.moneyCategories.id, categoryId), eq(s.moneyCategories.userId, userId)));
  if (!c) throw new MoneyError("Category not found.", "categoryId");
  if (c.kind !== kind) throw new MoneyError(kind === "income" ? "Pick an income category." : "Pick an expense category.", "categoryId");
}

// ---------------------------------------------------------------- transactions

export type TxnFilter = { from?: string; to?: string; categoryId?: string | null; kind?: TxnKind | null; q?: string | null; limit?: number };

export async function listTransactions(userId: string, f: TxnFilter = {}) {
  const conds = [eq(s.moneyTransactions.userId, userId)];
  if (f.from) conds.push(gte(s.moneyTransactions.date, f.from));
  if (f.to) conds.push(lte(s.moneyTransactions.date, f.to));
  if (f.categoryId === "none") conds.push(isNull(s.moneyTransactions.categoryId));
  else if (f.categoryId) conds.push(eq(s.moneyTransactions.categoryId, f.categoryId));
  if (f.kind) conds.push(eq(s.moneyTransactions.kind, f.kind));
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(s.moneyTransactions.title, like), ilike(s.moneyTransactions.note, like))!);
  }
  return db()
    .select()
    .from(s.moneyTransactions)
    .where(and(...conds))
    .orderBy(desc(s.moneyTransactions.date), desc(s.moneyTransactions.createdAt))
    .limit(f.limit ?? 1000);
}

export async function createTransaction(userId: string, input: TransactionInput, extra: { billId?: string; savingsGoalId?: string; tripId?: string } = {}, ex?: Executor) {
  await moneySetup(userId);
  const run = async (tx: Executor) => {
    await assertCategory(tx, userId, input.categoryId, input.kind);
    const [t] = await tx
      .insert(s.moneyTransactions)
      .values({ userId, ...input, ...extra })
      .returning();
    await audit(tx, userId, "money_transaction", t!.id, "created", { kind: t!.kind, amount: t!.amount, currency: t!.currency });
    return t!;
  };
  const t = ex ? await run(ex) : await db().transaction(run);
  if (t.kind === "expense" && t.categoryId) await checkBudgetAlert(userId, t.categoryId, t.date);
  return t;
}

export async function updateTransaction(userId: string, id: string, input: TransactionInput) {
  const t = await db().transaction(async (tx) => {
    await assertCategory(tx, userId, input.categoryId, input.kind);
    const [t] = await tx
      .update(s.moneyTransactions)
      .set(input)
      .where(and(eq(s.moneyTransactions.id, id), eq(s.moneyTransactions.userId, userId)))
      .returning();
    if (!t) throw new MoneyError("Transaction not found.");
    await audit(tx, userId, "money_transaction", id, "updated", {});
    return t;
  });
  if (t.kind === "expense" && t.categoryId) await checkBudgetAlert(userId, t.categoryId, t.date);
  return t;
}

export async function deleteTransaction(userId: string, id: string) {
  await db().transaction(async (tx) => {
    const [t] = await tx
      .delete(s.moneyTransactions)
      .where(and(eq(s.moneyTransactions.id, id), eq(s.moneyTransactions.userId, userId)))
      .returning();
    if (!t) throw new MoneyError("Transaction not found.");
    // Taking back money put into a savings goal takes it off the goal too.
    if (t.savingsGoalId) await addToSavings(tx, userId, t.savingsGoalId, -t.amount, t.currency);
    await audit(tx, userId, "money_transaction", id, "deleted", { amount: t.amount, currency: t.currency });
  });
}

// ---------------------------------------------------------------- budgets

/** Each expense category's limit in effect for `month` (latest row on or before it). */
function limitsFor(rows: { categoryId: string; month: string; amount: number }[], month: string) {
  const out = new Map<string, number>();
  const sorted = [...rows].sort((a, b) => a.month.localeCompare(b.month));
  for (const r of sorted) if (r.month <= month) out.set(r.categoryId, r.amount);
  for (const [k, v] of out) if (!v) out.delete(k);
  return out;
}

/** Set or clear (amount null) a category's limit from `month` on. */
export async function setBudgetLimit(userId: string, categoryId: string, month: string, amount: number | null) {
  await assertCategory(db(), userId, categoryId, "expense");
  const m = monthStart(month);
  await db()
    .insert(s.moneyBudgets)
    .values({ userId, categoryId, month: m, amount: amount ?? 0 })
    .onConflictDoUpdate({ target: [s.moneyBudgets.userId, s.moneyBudgets.categoryId, s.moneyBudgets.month], set: { amount: amount ?? 0 } });
  // Later months that had their own limit keep it; ones that just followed this month follow the change.
}

/** Fill every expense category's limit from the method's split of the monthly income, by its share of the bucket. */
export async function applyMethodToCategories(userId: string, month: string) {
  const settings = await moneySetup(userId);
  const targets = bucketTargets(settings.method, settings.monthlyIncome ?? 0, settings.customSplit ?? null);
  if (!targets || !settings.monthlyIncome) throw new MoneyError("Set your monthly income and a budget method first.");
  const cats = (await listCategories(userId)).filter((c) => c.kind === "expense" && c.bucket);
  // Split each bucket by how the last three months were actually spent, evenly when there's no history.
  const from = addMonths(month, -3);
  const to = DateTime.fromISO(monthStart(month)).minus({ days: 1 }).toISODate()!;
  const past = await listTransactions(userId, { from, to, kind: "expense" });
  const spent = new Map(byCategory(past, settings.currency, settings.rates).map((r) => [r.categoryId, r.total]));
  for (const bucket of ["needs", "wants", "savings"] as const) {
    const inBucket = cats.filter((c) => c.bucket === bucket);
    if (!inBucket.length) continue;
    const total = inBucket.reduce((n, c) => n + (spent.get(c.id) ?? 0), 0);
    for (const c of inBucket) {
      const share = total > 0 ? (spent.get(c.id) ?? 0) / total : 1 / inBucket.length;
      const amount = Math.round(targets[bucket] * share);
      await setBudgetLimit(userId, c.id, month, amount > 0 ? amount : null);
    }
  }
}

export async function budgetOverview(userId: string, month: string) {
  const settings = await moneySetup(userId);
  const m = monthStart(month);
  const last = addMonths(m, -1);
  const end = DateTime.fromISO(m).endOf("month").toISODate()!;
  const [cats, rows, txns] = await Promise.all([
    listCategories(userId, { archived: true }),
    db().select({ categoryId: s.moneyBudgets.categoryId, month: s.moneyBudgets.month, amount: s.moneyBudgets.amount }).from(s.moneyBudgets).where(eq(s.moneyBudgets.userId, userId)),
    listTransactions(userId, { from: last, to: end }),
  ]);
  const base = settings.currency;
  const rates = settings.rates;
  const thisMonth = txns.filter((t) => t.date >= m);
  const lastMonth = txns.filter((t) => t.date < m);
  const spentNow = new Map(byCategory(thisMonth, base, rates).map((r) => [r.categoryId, r.total]));
  const spentLast = new Map(byCategory(lastMonth, base, rates).map((r) => [r.categoryId, r.total]));
  const limits = limitsFor(rows, m);
  const lastLimits = limitsFor(rows, last);
  const lines = cats
    .filter((c) => c.kind === "expense" && (!c.archivedAt || limits.has(c.id) || spentNow.has(c.id)))
    .map((c) => {
      const limit = limits.get(c.id) ?? null;
      const spent = spentNow.get(c.id) ?? 0;
      const { carried, available } = limit ? availableThisMonth(limit, settings.carryOver, lastLimits.get(c.id) ?? null, spentLast.get(c.id) ?? 0) : { carried: 0, available: 0 };
      return {
        category: c,
        limit,
        carried,
        available: limit ? available : null,
        spent,
        left: limit ? round2(available - spent) : null,
        pct: limit ? Math.round((spent / available) * 100) : null,
        state: budgetState(spent, limit ? available : null),
      };
    });
  const t = totals(thisMonth, base, rates);
  const targets = bucketTargets(settings.method, settings.monthlyIncome ?? 0, settings.customSplit ?? null);
  const buckets = (["needs", "wants", "savings"] as const).map((b) => {
    const inBucket = lines.filter((l) => l.category.bucket === b);
    return {
      bucket: b,
      target: targets?.[b] ?? null,
      planned: round2(inBucket.reduce((n, l) => n + (l.available ?? 0), 0)),
      spent: round2(inBucket.reduce((n, l) => n + l.spent, 0)),
    };
  });
  const planned = round2(lines.reduce((n, l) => n + (l.available ?? 0), 0));
  const spentBudgeted = round2(lines.filter((l) => l.limit).reduce((n, l) => n + l.spent, 0));
  return {
    settings,
    month: m,
    lines,
    buckets,
    totals: t,
    planned,
    spentBudgeted,
    utilization: planned > 0 ? Math.round((spentBudgeted / planned) * 100) : null,
    uncategorized: spentNow.get(null) ?? 0,
  };
}

/**
 * After an expense lands, tell the person once per category and month when spending reaches
 * 80% of the limit, and once more when it goes over. The fire key makes repeats a no-op.
 */
export async function checkBudgetAlert(userId: string, categoryId: string, date: string) {
  const settings = await moneySetup(userId);
  const m = monthStart(date);
  const end = DateTime.fromISO(m).endOf("month").toISODate()!;
  const [rows, txns, [cat]] = await Promise.all([
    db().select({ categoryId: s.moneyBudgets.categoryId, month: s.moneyBudgets.month, amount: s.moneyBudgets.amount }).from(s.moneyBudgets).where(and(eq(s.moneyBudgets.userId, userId), eq(s.moneyBudgets.categoryId, categoryId))),
    listTransactions(userId, { from: addMonths(m, -1), to: end, categoryId, kind: "expense" }),
    db().select().from(s.moneyCategories).where(eq(s.moneyCategories.id, categoryId)),
  ]);
  const limit = limitsFor(rows, m).get(categoryId);
  if (!limit || !cat) return null;
  const spent = byCategory(txns.filter((t) => t.date >= m), settings.currency, settings.rates)[0]?.total ?? 0;
  const lastSpent = byCategory(txns.filter((t) => t.date < m), settings.currency, settings.rates)[0]?.total ?? 0;
  const { available } = availableThisMonth(limit, settings.carryOver, limitsFor(rows, addMonths(m, -1)).get(categoryId) ?? null, lastSpent);
  const state = budgetState(spent, available);
  if (state !== "near" && state !== "over") return null;
  const cur = settings.currency;
  const [n] = await db()
    .insert(s.notifications)
    .values({
      userId,
      fireKey: `budget:${categoryId}:${m}:${state}`,
      title: state === "over" ? `${cat.emoji} Over budget: ${cat.name}` : `${cat.emoji} ${cat.name} is close to its budget`,
      body:
        state === "over"
          ? `You've spent ${formatMoney(spent, cur)} of ${formatMoney(available, cur)} this month, ${formatMoney(spent - available, cur)} over.`
          : `You've spent ${formatMoney(spent, cur)} of ${formatMoney(available, cur)} this month (${Math.round((spent / available) * 100)}%).`,
      url: "/lifestyle/money/budget",
      deliveredChannels: ["in_app"],
    })
    .onConflictDoNothing({ target: s.notifications.fireKey })
    .returning();
  if (n) await deliverNotification(n, ["in_app", "push"]).catch(() => {});
  return state;
}

// ---------------------------------------------------------------- savings goals

export async function listSavingsGoals(userId: string, opts: { archived?: boolean } = {}) {
  return db()
    .select()
    .from(s.savingsGoals)
    .where(and(eq(s.savingsGoals.userId, userId), opts.archived ? isNotNull(s.savingsGoals.archivedAt) : isNull(s.savingsGoals.archivedAt)))
    .orderBy(sql`case ${s.savingsGoals.priority} when 'high' then 0 when 'medium' then 1 else 2 end`, asc(s.savingsGoals.targetDate), asc(s.savingsGoals.createdAt));
}

/**
 * Keep the savings goal's twin in the goal hierarchy in step: a measured "finances" goal whose
 * target and current value are the amounts, so it shows in Goals, planning pages and reviews.
 */
async function syncLinkedGoal(tx: Executor, userId: string, g: s.SavingsGoal, link: boolean, today: string) {
  if (!link) {
    if (g.goalId) await tx.update(s.savingsGoals).set({ goalId: null }).where(eq(s.savingsGoals.id, g.id));
    return null;
  }
  const values = {
    title: g.name,
    description: g.notes,
    category: "finances" as const,
    metricType: "numeric" as const,
    unit: g.currency,
    direction: "increase" as const,
    startValue: 0,
    targetValue: g.targetAmount,
    currentValue: g.savedAmount,
    priority: g.priority,
    icon: "piggy-bank" as const,
    status: g.completedAt ? ("completed" as const) : ("active" as const),
    completedAt: g.completedAt,
  };
  if (g.goalId) {
    const [existing] = await tx.select().from(s.goals).where(and(eq(s.goals.id, g.goalId), eq(s.goals.userId, userId)));
    if (existing) {
      // Dates are left alone once linked: the person may have planned the goal on the Goals page.
      await tx.update(s.goals).set({ ...values, targetDate: g.targetDate ?? existing.targetDate }).where(eq(s.goals.id, existing.id));
      if (existing.currentValue !== g.savedAmount) await snapshotGoal(tx, userId, existing.id, "manual", "Saved amount updated");
      return existing.id;
    }
  }
  const target = g.targetDate && g.targetDate >= today ? g.targetDate : DateTime.fromISO(today).endOf("year").toISODate()!;
  const [created] = await tx
    .insert(s.goals)
    .values({ ...values, userId, level: "year", startDate: today, targetDate: target })
    .returning();
  await snapshotGoal(tx, userId, created!.id, "auto", "Goal created from Money & Budgeting");
  await tx.update(s.savingsGoals).set({ goalId: created!.id }).where(eq(s.savingsGoals.id, g.id));
  return created!.id;
}

export async function createSavingsGoal(userId: string, input: SavingsGoalInput, today: string) {
  const { linkGoal, ...values } = input;
  return db().transaction(async (tx) => {
    const [g] = await tx
      .insert(s.savingsGoals)
      .values({ userId, ...values, completedAt: values.savedAmount >= values.targetAmount ? new Date() : null })
      .returning();
    const goalId = await syncLinkedGoal(tx, userId, g!, linkGoal, today);
    await audit(tx, userId, "savings_goal", g!.id, "created", { name: g!.name });
    return { ...g!, goalId };
  });
}

export async function updateSavingsGoal(userId: string, id: string, input: SavingsGoalInput, today: string) {
  const { linkGoal, ...values } = input;
  return db().transaction(async (tx) => {
    const [existing] = await tx.select().from(s.savingsGoals).where(and(eq(s.savingsGoals.id, id), eq(s.savingsGoals.userId, userId)));
    if (!existing) throw new MoneyError("Savings goal not found.");
    const done = values.savedAmount >= values.targetAmount;
    const [g] = await tx
      .update(s.savingsGoals)
      .set({ ...values, completedAt: done ? (existing.completedAt ?? new Date()) : null })
      .where(eq(s.savingsGoals.id, id))
      .returning();
    const goalId = await syncLinkedGoal(tx, userId, g!, linkGoal, today);
    return { ...g!, goalId };
  });
}

async function addToSavings(tx: Executor, userId: string, id: string, delta: number, currency: string) {
  const [g] = await tx.select().from(s.savingsGoals).where(and(eq(s.savingsGoals.id, id), eq(s.savingsGoals.userId, userId))).for("update");
  if (!g) return null;
  // A contribution in another currency is converted with the person's rates.
  let amount = delta;
  if (currency !== g.currency) {
    const settings = await moneySetup(userId, tx);
    const inBase = toBase(delta, currency, settings.currency, settings.rates);
    const goalRate = settings.currency === g.currency ? 1 : (settings.rates[g.currency] ?? null);
    if (inBase === null || !goalRate) throw new MoneyError(`Add an exchange rate for ${currency} and ${g.currency} in Money settings first.`, "amount");
    amount = round2(inBase / goalRate);
  }
  const saved = Math.max(0, round2(g.savedAmount + amount));
  const done = saved >= g.targetAmount;
  const [u] = await tx
    .update(s.savingsGoals)
    .set({ savedAmount: saved, completedAt: done ? (g.completedAt ?? new Date()) : null })
    .where(eq(s.savingsGoals.id, id))
    .returning();
  if (u!.goalId) {
    const [goal] = await tx.select().from(s.goals).where(and(eq(s.goals.id, u!.goalId), eq(s.goals.userId, userId)));
    if (goal) {
      await tx
        .update(s.goals)
        .set({ currentValue: saved, status: done ? "completed" : goal.status === "completed" ? "active" : goal.status, completedAt: done ? (goal.completedAt ?? new Date()) : null })
        .where(eq(s.goals.id, goal.id));
      await snapshotGoal(tx, userId, goal.id, "manual", delta > 0 ? `Saved ${formatMoney(amount, g.currency)}` : `Took out ${formatMoney(-amount, g.currency)}`);
    }
  }
  return { goal: u!, justCompleted: done && !g.completedAt };
}

/**
 * Put money into (or take it out of) a savings goal. With `record`, a deposit is also recorded as
 * a "Savings" expense, so the month's balance shows the money set aside.
 */
export async function contributeToSavings(userId: string, id: string, input: { amount: number; date: string; record: boolean }) {
  return db().transaction(async (tx) => {
    const [g] = await tx.select().from(s.savingsGoals).where(and(eq(s.savingsGoals.id, id), eq(s.savingsGoals.userId, userId)));
    if (!g) throw new MoneyError("Savings goal not found.");
    if (input.record && input.amount > 0) {
      const [cat] = await tx
        .select()
        .from(s.moneyCategories)
        .where(and(eq(s.moneyCategories.userId, userId), eq(s.moneyCategories.kind, "expense"), eq(s.moneyCategories.bucket, "savings")))
        .orderBy(asc(s.moneyCategories.sortOrder))
        .limit(1);
      await tx.insert(s.moneyTransactions).values({
        userId,
        kind: "expense",
        amount: input.amount,
        currency: g.currency,
        categoryId: cat?.id ?? null,
        date: input.date,
        title: `Saved for ${g.name}`,
        savingsGoalId: g.id,
      });
    }
    const r = await addToSavings(tx, userId, id, input.amount, g.currency);
    await audit(tx, userId, "savings_goal", id, "contribution", { amount: input.amount });
    return r!;
  });
}

export async function setSavingsGoalArchived(userId: string, id: string, archived: boolean) {
  const [g] = await db()
    .update(s.savingsGoals)
    .set({ archivedAt: archived ? new Date() : null })
    .where(and(eq(s.savingsGoals.id, id), eq(s.savingsGoals.userId, userId)))
    .returning();
  if (!g) throw new MoneyError("Savings goal not found.");
}

/** Delete a savings goal. Its transactions stay (unlinked); the linked goal in Goals stays too. */
export async function deleteSavingsGoal(userId: string, id: string) {
  const [g] = await db().delete(s.savingsGoals).where(and(eq(s.savingsGoals.id, id), eq(s.savingsGoals.userId, userId))).returning();
  if (!g) throw new MoneyError("Savings goal not found.");
}

// ---------------------------------------------------------------- bills

export function billRepeat(b: Pick<s.Bill, "repeatUnit" | "repeatEvery" | "weekdays" | "monthDay" | "startDate" | "endDate">): Repeat {
  return { unit: b.repeatUnit, every: b.repeatEvery, weekdays: b.weekdays, monthDay: b.monthDay, start: b.startDate, end: b.endDate };
}

export async function listBills(userId: string, opts: { archived?: boolean } = {}) {
  return db()
    .select()
    .from(s.bills)
    .where(and(eq(s.bills.userId, userId), opts.archived ? isNotNull(s.bills.archivedAt) : isNull(s.bills.archivedAt)))
    .orderBy(sql`${s.bills.nextDue} asc nulls last`, asc(s.bills.name));
}

function billValues(input: BillInput) {
  return {
    ...input,
    weekdays: input.repeatUnit === "week" && input.weekdays.length ? input.weekdays : null,
    monthDay: input.repeatUnit === "month" ? input.monthDay : null,
  };
}

export async function createBill(userId: string, input: BillInput) {
  await assertCategory(db(), userId, input.categoryId, "expense");
  const values = billValues(input);
  const nextDue = firstDateFrom(billRepeat(values), values.startDate);
  const [b] = await db().insert(s.bills).values({ userId, ...values, nextDue }).returning();
  return b!;
}

export async function updateBill(userId: string, id: string, input: BillInput) {
  await assertCategory(db(), userId, input.categoryId, "expense");
  const [existing] = await db().select().from(s.bills).where(and(eq(s.bills.id, id), eq(s.bills.userId, userId)));
  if (!existing) throw new MoneyError("Bill not found.");
  const values = billValues(input);
  // Keep the bill's place in its schedule: the next due date after the last payment, or from the start.
  const from = existing.lastPaidOn && existing.lastPaidOn >= values.startDate ? (nextDate(billRepeat(values), existing.lastPaidOn) ?? null) : firstDateFrom(billRepeat(values), values.startDate);
  const [b] = await db().update(s.bills).set({ ...values, nextDue: from }).where(eq(s.bills.id, id)).returning();
  return b!;
}

/** Record a payment for the bill's current due date and move it on to the next one. */
export async function payBill(userId: string, id: string, input: { amount: number; date: string; paymentMethod: s.Bill["paymentMethod"] }) {
  const t = await db().transaction(async (tx) => {
    const [b] = await tx.select().from(s.bills).where(and(eq(s.bills.id, id), eq(s.bills.userId, userId))).for("update");
    if (!b) throw new MoneyError("Bill not found.");
    if (!b.nextDue) throw new MoneyError("This bill has no payments left.");
    const [t] = await tx
      .insert(s.moneyTransactions)
      .values({
        userId,
        kind: "expense",
        amount: input.amount,
        currency: b.currency,
        categoryId: b.categoryId,
        date: input.date,
        title: b.name,
        paymentMethod: input.paymentMethod ?? b.paymentMethod,
        billId: b.id,
      })
      .returning();
    await tx
      .update(s.bills)
      .set({ lastPaidOn: b.nextDue, nextDue: nextDate(billRepeat(b), b.nextDue) })
      .where(eq(s.bills.id, id));
    await audit(tx, userId, "bill", id, "paid", { due: b.nextDue, amount: input.amount });
    return t!;
  });
  if (t.categoryId) await checkBudgetAlert(userId, t.categoryId, t.date);
  return t;
}

/** Skip the current due date without recording a payment. */
export async function skipBill(userId: string, id: string) {
  const [b] = await db().select().from(s.bills).where(and(eq(s.bills.id, id), eq(s.bills.userId, userId)));
  if (!b || !b.nextDue) throw new MoneyError("Bill not found.");
  await db().update(s.bills).set({ nextDue: nextDate(billRepeat(b), b.nextDue) }).where(eq(s.bills.id, id));
}

export async function setBillArchived(userId: string, id: string, archived: boolean) {
  const [b] = await db().update(s.bills).set({ archivedAt: archived ? new Date() : null }).where(and(eq(s.bills.id, id), eq(s.bills.userId, userId))).returning();
  if (!b) throw new MoneyError("Bill not found.");
}

export async function deleteBill(userId: string, id: string) {
  const [b] = await db().delete(s.bills).where(and(eq(s.bills.id, id), eq(s.bills.userId, userId))).returning();
  if (!b) throw new MoneyError("Bill not found.");
}

/**
 * Every due date of the person's bills between two dates (for the calendar). An unpaid date
 * before `from` shows on `from`'s side as overdue only when `today` is in range.
 */
export async function billDueDates(userId: string, from: string, to: string, today: string) {
  const list = await listBills(userId);
  const out: { bill: s.Bill; date: string; overdue: boolean }[] = [];
  for (const b of list) {
    if (!b.nextDue) continue;
    for (const d of repeatDates(billRepeat(b), b.nextDue > from ? b.nextDue : from, to, 60)) {
      if (d >= b.nextDue) out.push({ bill: b, date: d, overdue: d < today });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Bills that need paying on or before `date` (unpaid ones from earlier days included). */
export async function billsDueBy(userId: string, date: string) {
  return db()
    .select()
    .from(s.bills)
    .where(and(eq(s.bills.userId, userId), isNull(s.bills.archivedAt), isNotNull(s.bills.nextDue), lte(s.bills.nextDue, date)))
    .orderBy(asc(s.bills.nextDue));
}

// ---------------------------------------------------------------- overview

export async function moneyOverview(userId: string, today: string) {
  const settings = await moneySetup(userId);
  const m = monthStart(today);
  const end = DateTime.fromISO(m).endOf("month").toISODate()!;
  const trendFrom = addMonths(m, -5);
  const [cats, txns, goals, billList, budget] = await Promise.all([
    listCategories(userId, { archived: true }),
    listTransactions(userId, { from: trendFrom, to: end }),
    listSavingsGoals(userId),
    listBills(userId),
    budgetOverview(userId, m),
  ]);
  const base = settings.currency;
  const rates: Rates = settings.rates;
  const month = txns.filter((t) => t.date >= m);
  const t = totals(month, base, rates);
  const savingsTotal = round2(goals.reduce((n, g) => n + (toBase(g.savedAmount, g.currency, base, rates) ?? 0), 0));
  const savingsTarget = round2(goals.reduce((n, g) => n + (toBase(g.targetAmount, g.currency, base, rates) ?? 0), 0));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const spending = byCategory(month, base, rates).map((r) => ({ ...r, category: r.categoryId ? (catById.get(r.categoryId) ?? null) : null }));
  const upcoming = billList.filter((b) => b.nextDue && b.nextDue <= DateTime.fromISO(today).plus({ days: 30 }).toISODate()!);
  return {
    settings,
    today,
    month: m,
    totals: t,
    savingsTotal,
    savingsTarget,
    trend: monthlyTrend(txns, m, 6, base, rates),
    daily: dailySpending(month, m, today < end ? today : end, base, rates),
    spending,
    recent: txns.slice(0, 8),
    categories: cats,
    goals: goals.map((g) => ({ goal: g, ...savingsProgress(g.targetAmount, g.savedAmount, g.targetDate, today) })),
    bills: upcoming.map((b) => ({ bill: b, status: billStatus(b.nextDue, today) })),
    budget,
    hasData: txns.length > 0 || goals.length > 0 || billList.length > 0,
  };
}

// ---------------------------------------------------------------- reminders

/**
 * Bill reminders: one notification per bill and due date, sent `remind_days_before` days ahead in
 * the person's own time zone. Idempotent through the notification's fire key.
 */
export async function sendBillReminders(now = new Date()) {
  const utcToday = now.toISOString().slice(0, 10);
  const rows = await db()
    .select({ bill: s.bills, tz: s.userPreferences.timezone })
    .from(s.bills)
    .innerJoin(s.userPreferences, eq(s.userPreferences.userId, s.bills.userId))
    .where(
      and(
        isNull(s.bills.archivedAt),
        isNotNull(s.bills.nextDue),
        isNotNull(s.bills.remindDaysBefore),
        // A cheap pre-filter in UTC; the exact local check is below.
        sql`${s.bills.nextDue} - ${s.bills.remindDaysBefore} <= ${utcToday}::date + 1`,
        sql`${s.bills.nextDue} >= ${utcToday}::date - 7`,
      ),
    );
  let sent = 0;
  for (const { bill: b, tz } of rows) {
    const today = todayIn(tz, now);
    const remindOn = DateTime.fromISO(b.nextDue!).minus({ days: b.remindDaysBefore ?? 0 }).toISODate()!;
    if (today < remindOn) continue;
    const days = Math.round(DateTime.fromISO(b.nextDue!).diff(DateTime.fromISO(today), "days").days);
    const when = days < 0 ? `was due ${-days} day${days === -1 ? "" : "s"} ago` : days === 0 ? "is due today" : days === 1 ? "is due tomorrow" : `is due in ${days} days`;
    const [n] = await db()
      .insert(s.notifications)
      .values({
        userId: b.userId,
        fireKey: `bill:${b.id}:${b.nextDue}`,
        title: `${b.emoji} ${b.name} ${when}`,
        body: `${formatMoney(b.amount, b.currency)}. Mark it paid in Money & Budgeting when it's done.`,
        url: "/lifestyle/money/bills",
        deliveredChannels: ["in_app"],
      })
      .onConflictDoNothing({ target: s.notifications.fireKey })
      .returning();
    if (n) {
      sent++;
      await deliverNotification(n, ["in_app", "push"]).catch(() => {});
    }
  }
  return sent;
}

/** Ids of the person's categories by name (lower case), for the assistant and tests. */
export async function categoryIdsByName(userId: string, names: string[]) {
  const rows = await db()
    .select({ id: s.moneyCategories.id, name: s.moneyCategories.name })
    .from(s.moneyCategories)
    .where(and(eq(s.moneyCategories.userId, userId), inArray(sql`lower(${s.moneyCategories.name})`, names.map((n) => n.toLowerCase()))));
  return new Map(rows.map((r) => [r.name.toLowerCase(), r.id]));
}
