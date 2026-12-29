import { and, asc, desc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { z } from "zod";
import { BUDGET_METHODS, CHORE_PRESETS, CURRENCIES, GROCERY_STAPLES } from "@/lib/constants";
import { bucketTargets, monthStart } from "@/lib/domain/money";
import { fairSplit, timesPerWeek } from "@/lib/domain/household";
import { addDays, todayIn } from "@/lib/domain/periods";
import { describeRepeat } from "@/lib/domain/repeat";
import { tripCountdown } from "@/lib/domain/travel";
import { isoDate } from "@/lib/validation/common";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { choreRepeat, myHousehold } from "@/server/services/household";
import { moneyOverview } from "@/server/services/money";
import { createSuggestion } from "@/server/services/suggestions";
import { listDestinations, listTrips } from "@/server/services/travel";
import { assertProposalRoom, ToolInputError, type ToolContext } from "./tools";

/**
 * Lifestyle tools for the assistant: read Money & Budgeting, the household and travel, and
 * propose an expense, a chore or shopping items. Read tools never write (Money is not set up
 * just by asking, and travel is read without syncing visited places). Proposals change nothing
 * until the person accepts them in GoalFlow.
 */

const today = (c: ToolContext) => todayIn(c.prefs.timezone, c.now);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

// ---------------------------------------------------------------- read

export async function getMoneyTool(c: ToolContext) {
  const [set] = await db().select({ id: s.moneySettings.userId }).from(s.moneySettings).where(eq(s.moneySettings.userId, c.userId));
  if (!set) return { setUp: false, message: "Money & Budgeting isn't set up yet. The person can start it under Lifestyle → Money." };
  const d = today(c);
  const o = await moneyOverview(c.userId, d);
  const cur = o.settings.currency;
  return {
    setUp: true,
    currency: cur,
    month: o.month,
    thisMonth: { income: o.totals.income, spent: o.totals.expense, leftOver: o.totals.net },
    budget: {
      method: o.settings.method,
      usedPct: o.budget.utilization,
      over: o.budget.lines.filter((l) => l.state === "over").map((l) => ({ category: l.category.name, spent: l.spent, limit: l.available })),
      near: o.budget.lines.filter((l) => l.state === "near").map((l) => ({ category: l.category.name, spent: l.spent, limit: l.available })),
    },
    topSpending: o.spending.slice(0, 5).map((x) => ({ category: x.category?.name ?? "Uncategorised", total: x.total })),
    billsDueSoon: o.bills
      .filter((b) => b.bill.nextDue && b.bill.nextDue <= addDays(d, 14))
      .map((b) => ({ name: b.bill.name, amount: b.bill.amount, currency: b.bill.currency, due: b.bill.nextDue, status: b.status })),
    savingsGoals: o.goals.map((g) => ({ name: g.goal.name, saved: g.goal.savedAmount, target: g.goal.targetAmount, currency: g.goal.currency, pct: g.pct, targetDate: g.goal.targetDate })),
    expenseCategories: o.categories.filter((x) => x.kind === "expense" && !x.archivedAt).map((x) => x.name),
    incomeCategories: o.categories.filter((x) => x.kind === "income" && !x.archivedAt).map((x) => x.name),
  };
}

export async function getHouseholdTool(c: ToolContext) {
  const hh = await myHousehold(c.userId);
  if (!hh) return { setUp: false, message: "There's no household yet. The person can set one up under Lifestyle → Household." };
  const d = today(c);
  const [chores, lists, low] = await Promise.all([
    db().select().from(s.chores).where(and(eq(s.chores.householdId, hh.household.id), isNull(s.chores.archivedAt))),
    db()
      .select({ list: s.shoppingLists, open: sql<number>`(select count(*)::int from shopping_items i where i.list_id = ${s.shoppingLists.id} and not i.purchased)` })
      .from(s.shoppingLists)
      .where(and(eq(s.shoppingLists.householdId, hh.household.id), eq(s.shoppingLists.isTemplate, false), isNull(s.shoppingLists.completedAt), isNull(s.shoppingLists.archivedAt)))
      .orderBy(sql`${s.shoppingLists.shopOn} asc nulls last`, desc(s.shoppingLists.createdAt))
      .limit(10),
    db()
      .select({ name: s.inventoryItems.name, quantity: s.inventoryItems.quantity, min: s.inventoryItems.minQuantity, unit: s.inventoryItems.unit })
      .from(s.inventoryItems)
      .where(and(eq(s.inventoryItems.householdId, hh.household.id), lte(s.inventoryItems.quantity, s.inventoryItems.minQuantity)))
      .orderBy(asc(s.inventoryItems.name))
      .limit(20),
  ]);
  const name = new Map(hh.members.map((m) => [m.id, m.id === hh.me.id ? `${m.name} (you)` : m.name]));
  const line = (x: s.Chore) => ({ id: x.id, title: x.title, due: x.nextDue, by: x.dueTime, assignee: x.assigneeId ? (name.get(x.assigneeId) ?? null) : "anyone", repeat: (() => { const r = choreRepeat(x); return r ? describeRepeat(r) : "once"; })() });
  const open = chores.filter((x) => x.nextDue);
  const perWeek = (x: s.Chore) => (x.estimatedMinutes ?? 15) * timesPerWeek({ unit: x.repeatUnit, every: x.repeatEvery, weekdays: x.weekdays });
  return {
    setUp: true,
    household: hh.household.name,
    people: hh.members.map((m) => ({ id: m.id, name: name.get(m.id), hasAccount: Boolean(m.userId) })),
    overdue: open.filter((x) => x.nextDue! < d).map(line),
    today: open.filter((x) => x.nextDue === d).map(line),
    nextSevenDays: open.filter((x) => x.nextDue! > d && x.nextDue! <= addDays(d, 7)).map(line),
    weeklyMinutesByPerson: [
      ...hh.members.map((m) => ({ person: name.get(m.id), minutes: Math.round(open.filter((x) => x.assigneeId === m.id).reduce((n, x) => n + perWeek(x), 0)) })),
      { person: "anyone (unassigned)", minutes: Math.round(open.filter((x) => !x.assigneeId).reduce((n, x) => n + perWeek(x), 0)) },
    ],
    shoppingLists: lists.map((l) => ({ id: l.list.id, name: l.list.name, shopOn: l.list.shopOn, openItems: l.open })),
    lowStock: low,
  };
}

export async function getTravelTool(c: ToolContext) {
  const d = today(c);
  const [{ trips }, { destinations }] = await Promise.all([listTrips(c.userId, d, { sync: false }), listDestinations(c.userId)]);
  const live = trips.filter((t) => t.phase === "upcoming" || t.phase === "ongoing");
  return {
    upcoming: live.map((t) => ({
      id: t.trip.id,
      title: t.trip.title,
      start: t.trip.startDate,
      end: t.trip.endDate,
      when: tripCountdown(t.trip, d),
      destination: t.destination ? [t.destination.name, t.destination.country].filter(Boolean).join(", ") : null,
      readyPct: t.ready.pct,
      packed: `${t.ready.pack.done}/${t.ready.pack.total}`,
      documents: `${t.ready.doc.done}/${t.ready.doc.total}`,
      booked: `${t.ready.booking.done}/${t.ready.booking.total}`,
      budget: t.trip.budget,
      spent: t.money.spent,
      currency: t.trip.currency,
      budgetState: t.money.state,
      saving: t.savings ? { saved: t.savings.savedAmount, target: t.savings.targetAmount } : null,
    })),
    past: trips.filter((t) => t.phase === "done").slice(-5).map((t) => ({ title: t.trip.title, start: t.trip.startDate, end: t.trip.endDate })),
    dreams: destinations.filter((x) => x.status === "dream").map((x) => ({ name: x.name, country: x.country, estimatedCost: x.estimatedCost, currency: x.currency, bestTime: x.bestTime })),
    visited: destinations.filter((x) => x.status === "visited").length,
  };
}

// ---------------------------------------------------------------- propose

const result = (row: { id: string }, extra: Record<string, unknown>) => ({
  suggestionId: row.id,
  status: "pending" as const,
  message: "Saved as a suggestion. Nothing changed yet: the person must accept it in GoalFlow.",
  ...extra,
});

export const ProposeMoneyInput = z.object({
  kind: z.enum(["expense", "income"]).default("expense"),
  amount: z.number().positive().max(1e11),
  currency: z.enum(CURRENCIES).optional().describe("Defaults to the person's main currency."),
  category: z.string().max(60).optional().describe("A category name from get_money_summary, e.g. Food or Transport."),
  title: z.string().max(120).default("").describe("What it was for, in the person's words."),
  date: isoDate.optional().describe("Local date. Defaults to today."),
});

export async function proposeMoney(c: ToolContext, i: z.infer<typeof ProposeMoneyInput>, source: "ai" | "rules") {
  await assertProposalRoom(c.userId);
  const d = today(c);
  const date = i.date ?? d;
  if (date > d) throw new ToolInputError("Record money on the day it happened, not a future date. For a future payment, add a bill in Money & Budgeting.");
  const [set] = await db().select().from(s.moneySettings).where(eq(s.moneySettings.userId, c.userId));
  const currency = i.currency ?? ((set?.currency as (typeof CURRENCIES)[number] | undefined) ?? "ETB");
  let category: { id: string; name: string } | null = null;
  if (i.category) {
    const want = i.category.trim().toLowerCase();
    const cats = await db()
      .select({ id: s.moneyCategories.id, name: s.moneyCategories.name })
      .from(s.moneyCategories)
      .where(and(eq(s.moneyCategories.userId, c.userId), eq(s.moneyCategories.kind, i.kind), isNull(s.moneyCategories.archivedAt)));
    category = cats.find((x) => x.name.toLowerCase() === want) ?? cats.find((x) => x.name.toLowerCase().includes(want) || want.includes(x.name.toLowerCase())) ?? null;
  }
  const warnings = i.category && !category ? [`No ${i.kind} category called “${i.category}”, so it will be uncategorised.`] : [];
  const row = await createSuggestion(c.userId, {
    kind: "lifestyle",
    title: `${i.kind === "income" ? "Record income" : "Record expense"}: ${i.title || category?.name || "money"}`,
    payload: { action: "money", kind: i.kind, amount: Math.round(i.amount * 100) / 100, currency, categoryId: category?.id ?? null, categoryName: category?.name ?? null, title: i.title, date },
    source,
  });
  return result(row, { amount: i.amount, currency, category: category?.name ?? null, date, warnings });
}

export const ProposeChoreInput = z.object({
  title: z.string().trim().min(1).max(120),
  startDate: isoDate.optional().describe("First (or only) date. Defaults to today."),
  repeat: z.enum(["none", "day", "week", "month"]).default("none"),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).optional().describe("For weekly chores: ISO weekdays, 1 = Monday."),
  dueTime: hhmm.optional().describe("Local HH:MM it should be done by."),
  assignee: z.string().max(80).optional().describe("A person's name from get_household. Leave out for anyone."),
});

export async function proposeChore(c: ToolContext, i: z.infer<typeof ProposeChoreInput>, source: "ai" | "rules") {
  await assertProposalRoom(c.userId);
  const hh = await myHousehold(c.userId);
  if (!hh) throw new ToolInputError("There's no household yet. The person can set one up under Lifestyle → Household.");
  const d = today(c);
  const startDate = i.startDate ?? d;
  if (startDate < d) throw new ToolInputError("Start the chore today or later.");
  let assignee: s.HouseholdMember | null = null;
  if (i.assignee) {
    const want = i.assignee.trim().toLowerCase();
    assignee = want === "me" || want === "myself" ? hh.me : (hh.members.find((m) => m.name.toLowerCase() === want) ?? hh.members.find((m) => m.name.toLowerCase().startsWith(want)) ?? null);
    if (!assignee) throw new ToolInputError(`No one called “${i.assignee}” is in the household.`);
  }
  const weekdays = i.repeat === "week" ? (i.weekdays?.length ? [...new Set(i.weekdays)].sort() : [DateTime.fromISO(startDate).weekday]) : [];
  const dup = await db()
    .select({ id: s.chores.id })
    .from(s.chores)
    .where(and(eq(s.chores.householdId, hh.household.id), isNull(s.chores.archivedAt), isNotNull(s.chores.nextDue), sql`lower(${s.chores.title}) = ${i.title.toLowerCase()}`));
  const row = await createSuggestion(c.userId, {
    kind: "lifestyle",
    title: `Add chore: ${i.title}`,
    payload: { action: "chore", title: i.title, startDate, repeat: i.repeat, weekdays, dueTime: i.dueTime ?? null, assigneeId: assignee?.id ?? null, assigneeName: assignee?.name ?? null },
    source,
  });
  return result(row, { title: i.title, startDate, repeat: i.repeat, weekdays, assignee: assignee?.name ?? "anyone", warnings: dup.length ? [`The household already has a chore called “${i.title}”.`] : [] });
}

export const ProposeShoppingInput = z.object({
  items: z.array(z.object({ name: z.string().trim().min(1).max(120), quantity: z.number().positive().max(10000).optional() })).min(1).max(40),
  list: z.string().max(80).optional().describe("Name of an open shopping list. Leave out to use the next open list, or start one."),
});

export async function proposeShopping(c: ToolContext, i: z.infer<typeof ProposeShoppingInput>, source: "ai" | "rules") {
  await assertProposalRoom(c.userId);
  const hh = await myHousehold(c.userId);
  if (!hh) throw new ToolInputError("There's no household yet. The person can set one up under Lifestyle → Household.");
  const lists = await db()
    .select()
    .from(s.shoppingLists)
    .where(and(eq(s.shoppingLists.householdId, hh.household.id), eq(s.shoppingLists.isTemplate, false), isNull(s.shoppingLists.completedAt), isNull(s.shoppingLists.archivedAt)))
    .orderBy(sql`${s.shoppingLists.shopOn} asc nulls last`, asc(s.shoppingLists.createdAt));
  const want = i.list?.trim().toLowerCase();
  const list = want ? (lists.find((l) => l.name.toLowerCase() === want) ?? lists.find((l) => l.name.toLowerCase().includes(want)) ?? null) : (lists[0] ?? null);
  const listName = list?.name ?? (i.list?.trim() || "Shopping");
  const row = await createSuggestion(c.userId, {
    kind: "lifestyle",
    title: `Add ${i.items.length} item${i.items.length === 1 ? "" : "s"} to ${listName}`,
    payload: { action: "shopping", listId: list?.id ?? null, listName, items: i.items.map((x) => ({ name: x.name, quantity: x.quantity ?? 1, unit: "", category: "groceries" as const })) },
    source,
  });
  return result(row, { list: listName, newList: !list, items: i.items.map((x) => x.name), warnings: [] });
}


// ---------------------------------------------------------------- bigger plans

async function mainCurrency(userId: string) {
  const [set] = await db().select({ currency: s.moneySettings.currency }).from(s.moneySettings).where(eq(s.moneySettings.userId, userId));
  return (set?.currency as (typeof CURRENCIES)[number] | undefined) ?? "ETB";
}

export const ProposeBudgetInput = z.object({
  monthlyIncome: z.number().positive().max(1e11).describe("Take-home pay per month."),
  currency: z.enum(CURRENCIES).optional(),
  method: z.enum(BUDGET_METHODS).exclude(["none", "custom"]).default("50_30_20").describe("50_30_20 (needs/wants/savings), 70_20_10 or 60_20_20."),
});

/** A monthly budget from an income: the split, then this month's category limits (from past spending). */
export async function proposeBudget(c: ToolContext, i: z.infer<typeof ProposeBudgetInput>, source: "ai" | "rules") {
  await assertProposalRoom(c.userId);
  const currency = i.currency ?? (await mainCurrency(c.userId));
  const split = bucketTargets(i.method, i.monthlyIncome, null)!;
  const month = monthStart(today(c));
  const row = await createSuggestion(c.userId, {
    kind: "lifestyle",
    title: `Monthly budget from ${Math.round(i.monthlyIncome).toLocaleString("en-US")} ${currency}`,
    payload: { action: "budget", monthlyIncome: i.monthlyIncome, currency, method: i.method, month, split },
    source,
  });
  return result(row, { currency, method: i.method, split, month, warnings: [] });
}

export const ProposeSavingsInput = z.object({
  name: z.string().trim().min(1).max(120).describe("What it's for, e.g. New MacBook."),
  targetAmount: z.number().positive().max(1e11),
  currency: z.enum(CURRENCIES).optional(),
  targetDate: isoDate.optional().describe("When they want it by."),
  emoji: z.string().max(16).optional(),
});

/** A savings goal, with the monthly amount needed when there's a date. */
export async function proposeSavingsGoal(c: ToolContext, i: z.infer<typeof ProposeSavingsInput>, source: "ai" | "rules") {
  await assertProposalRoom(c.userId);
  const d = today(c);
  if (i.targetDate && i.targetDate <= d) throw new ToolInputError("Pick a date in the future.");
  const currency = i.currency ?? (await mainCurrency(c.userId));
  const months = i.targetDate ? Math.max(1, Math.ceil(DateTime.fromISO(i.targetDate).diff(DateTime.fromISO(d), "months").months)) : null;
  const monthly = months ? Math.ceil(i.targetAmount / months) : null;
  const emoji = i.emoji ?? (/laptop|macbook|computer|phone|iphone|tablet|camera/i.test(i.name) ? "💻" : /car|bike|motor/i.test(i.name) ? "🚗" : /trip|travel|holiday|vacation/i.test(i.name) ? "✈️" : /house|home|flat|apartment/i.test(i.name) ? "🏠" : "🐷");
  const row = await createSuggestion(c.userId, {
    kind: "lifestyle",
    title: `Save for ${i.name}`,
    payload: { action: "savings", name: i.name, emoji, targetAmount: i.targetAmount, currency, targetDate: i.targetDate ?? null, monthlyContribution: monthly },
    source,
  });
  return result(row, { currency, months, monthly, warnings: [] });
}

export const ProposeChoreScheduleInput = z.object({
  focus: z.enum(["cleaning", "all"]).default("cleaning").describe("cleaning: weekly cleaning rota. all: a full household routine (daily, weekly and monthly)."),
  share: z.boolean().default(true).describe("Share the chores out fairly between the household's people."),
});

/** A chore rota from GoalFlow's presets, skipping chores the household already has; days spread out and shared fairly. */
export async function proposeChoreSchedule(c: ToolContext, i: z.infer<typeof ProposeChoreScheduleInput>, source: "ai" | "rules") {
  await assertProposalRoom(c.userId);
  const hh = await myHousehold(c.userId);
  if (!hh) throw new ToolInputError("There's no household yet. The person can set one up under Lifestyle → Household.");
  const have = new Set(
    (await db().select({ t: s.chores.title }).from(s.chores).where(and(eq(s.chores.householdId, hh.household.id), isNull(s.chores.archivedAt), isNotNull(s.chores.nextDue)))).map((r) => r.t.toLowerCase()),
  );
  const CLEAN = ["Wash the dishes", "Take out the trash", "Clean the kitchen", "Sweep and mop", "Vacuum", "Clean the bathroom", "Do the laundry", "Change bed sheets"];
  const picks = CHORE_PRESETS.filter((p) => (i.focus === "all" ? p.unit !== "month" || p.every <= 1 : CLEAN.includes(p.title)) && !have.has(p.title.toLowerCase()));
  if (!picks.length) return { status: "nothing_to_change" as const, message: "The household already has all of these chores. See them on the Chores page." };
  // Weekly chores on different days (Saturday first, then weekday evenings), so no day is crowded.
  const ORDER = [6, 2, 4, 7, 1, 3, 5];
  let k = 0;
  const people = hh.members;
  const perWeek = (p: (typeof picks)[number]) => p.minutes * timesPerWeek({ unit: p.unit, every: p.every, weekdays: p.weekdays ?? null });
  const { assignment } = i.share && people.length > 1 ? fairSplit(picks.map((p) => ({ id: p.title, minutesPerWeek: perWeek(p) })), people.map((m) => ({ id: m.id }))) : { assignment: new Map<string, string>() };
  const chores = picks.map((p) => {
    const weekdays = p.unit === "week" ? (p.weekdays ?? [ORDER[k++ % ORDER.length]!]) : [];
    const who = assignment.get(p.title) ?? (people.length === 1 ? hh.me.id : null);
    return { title: p.title, category: p.category, minutes: p.minutes, repeat: p.unit === "year" ? ("month" as const) : (p.unit as "day" | "week" | "month"), every: p.every, weekdays, assigneeId: who, assigneeName: who ? (people.find((m) => m.id === who)?.name ?? null) : null };
  });
  const name = i.focus === "cleaning" ? "Weekly cleaning schedule" : "Household routine";
  const row = await createSuggestion(c.userId, { kind: "lifestyle", title: name, payload: { action: "chores", name, startDate: today(c), chores }, source });
  return result(row, { name, chores: chores.map((x) => ({ title: x.title, repeat: x.repeat, every: x.every, weekdays: x.weekdays, assignee: x.assigneeName ?? "anyone" })), warnings: [] });
}

export const ProposeGroceryInput = z.object({
  weeks: z.number().int().min(1).max(4).default(1),
  list: z.string().max(80).optional().describe("Name for the new list."),
});

/** A grocery list for some weeks: staples scaled to the household's size, plus anything running low. */
export async function proposeGroceryList(c: ToolContext, i: z.infer<typeof ProposeGroceryInput>, source: "ai" | "rules") {
  await assertProposalRoom(c.userId);
  const hh = await myHousehold(c.userId);
  if (!hh) throw new ToolInputError("There's no household yet. The person can set one up under Lifestyle → Household.");
  const size = Math.max(1, hh.household.size ?? hh.members.length);
  const round = (n: number) => (n >= 5 ? Math.round(n) : Math.round(n * 4) / 4);
  const items: { name: string; quantity: number; unit: string; category: (typeof GROCERY_STAPLES)[number]["category"] }[] = GROCERY_STAPLES.map((g) => ({
    name: g.name,
    quantity: Math.max(g.minimum ?? 0, round(g.perPersonWeek * size * i.weeks)),
    unit: g.unit,
    category: g.category,
  }));
  const low = await db()
    .select()
    .from(s.inventoryItems)
    .where(and(eq(s.inventoryItems.householdId, hh.household.id), lte(s.inventoryItems.quantity, s.inventoryItems.minQuantity)));
  for (const l of low) if (!items.some((x) => x.name.toLowerCase() === l.name.toLowerCase())) items.push({ name: l.name, quantity: Math.max(1, round(l.minQuantity * 2 - l.quantity)), unit: l.unit, category: l.category });
  const listName = i.list?.trim() || `Groceries for ${i.weeks === 1 ? "the week" : `${i.weeks} weeks`}`;
  const row = await createSuggestion(c.userId, {
    kind: "lifestyle",
    title: listName,
    payload: { action: "shopping", listId: null, listName, items: items.map((x) => ({ name: x.name, quantity: x.quantity, unit: x.unit, category: x.category })) },
    source,
  });
  return result(row, { list: listName, people: size, items: items.map((x) => `${x.quantity} ${x.unit} ${x.name}`.trim()), lowStockAdded: low.length, warnings: [] });
}

export const ProposeTripInput = z.object({
  destination: z.string().trim().min(1).max(120).describe("Place name, e.g. Zanzibar."),
  country: z.string().max(80).optional(),
  days: z.number().int().min(1).max(60).optional().describe("Length in days; used with startDate when endDate is left out."),
  startDate: isoDate.optional().describe("Defaults to about a month from today."),
  endDate: isoDate.optional(),
  travelers: z.number().int().min(1).max(50).optional(),
  budget: z.number().positive().max(1e11).optional(),
  currency: z.enum(CURRENCIES).optional(),
  plans: z
    .array(z.object({ day: z.number().int().min(1).max(60), title: z.string().trim().min(1).max(200), time: hhmm.optional() }))
    .max(60)
    .optional()
    .describe("Day-by-day plan, day 1 is the first day. Leave out for a simple arrive, explore and go home outline."),
});

/** A trip with dates, a budget, a starter packing list and a day-by-day outline. Matches a destination already on the person's list. */
export async function proposeTrip(c: ToolContext, i: z.infer<typeof ProposeTripInput>, source: "ai" | "rules") {
  await assertProposalRoom(c.userId);
  const d = today(c);
  const start = i.startDate ?? addDays(d, 30);
  if (start < d) throw new ToolInputError("Start the trip today or later.");
  const end = i.endDate ?? addDays(start, (i.days ?? 5) - 1);
  if (end < start) throw new ToolInputError("The trip ends before it starts.");
  const len = Math.round(DateTime.fromISO(end).diff(DateTime.fromISO(start), "days").days) + 1;
  const { destinations } = await listDestinations(c.userId);
  const want = i.destination.toLowerCase();
  const known = destinations.find((x) => x.name.toLowerCase() === want) ?? destinations.find((x) => x.name.toLowerCase().includes(want) || want.includes(x.name.toLowerCase())) ?? null;
  const currency = i.currency ?? ((known?.currency as (typeof CURRENCIES)[number] | undefined) ?? (await mainCurrency(c.userId)));
  const budget = i.budget ?? known?.estimatedCost ?? null;
  const dayDate = (n: number) => addDays(start, n - 1);
  const plans = i.plans?.length
    ? i.plans.filter((p) => p.day <= len).map((p) => ({ date: dayDate(p.day), title: p.title, time: p.time ?? null }))
    : [
        { date: start, title: `Arrive in ${known?.name ?? i.destination} and settle in`, time: null },
        ...Array.from({ length: Math.max(0, len - 2) }, (_, k) => ({ date: dayDate(k + 2), title: k === 0 ? `Explore ${known?.name ?? i.destination}` : k === len - 3 ? "Free day: rest and souvenirs" : `Day trip or activity ${k}`, time: null })),
        ...(len > 1 ? [{ date: end, title: "Travel home", time: null }] : []),
      ];
  const name = known?.name ?? i.destination;
  const title = `${len}-day trip to ${name}`;
  const emoji = known?.emoji ?? (/zanzibar|beach|island|coast|mombasa|diani/i.test(name) ? "🏝️" : /mountain|simien|bale|trek/i.test(name) ? "🏔️" : "✈️");
  const row = await createSuggestion(c.userId, {
    kind: "lifestyle",
    title,
    payload: { action: "trip", title, emoji, destinationId: known?.id ?? null, destinationName: name, country: known?.country ?? i.country ?? "", startDate: start, endDate: end, travelers: i.travelers ?? 1, budget, currency, packing: true, plans },
    source,
  });
  return result(row, { title, startDate: start, endDate: end, days: len, budget, currency, onYourList: Boolean(known), plans: plans.map((p) => `${p.date}: ${p.title}`), warnings: i.startDate ? [] : [`I picked ${start} to ${end}; change the dates after accepting if they don't suit you.`] });
}
