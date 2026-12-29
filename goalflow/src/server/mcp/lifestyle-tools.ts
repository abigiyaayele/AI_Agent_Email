import { and, asc, desc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { z } from "zod";
import { CURRENCIES } from "@/lib/constants";
import { timesPerWeek } from "@/lib/domain/household";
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
    payload: { action: "shopping", listId: list?.id ?? null, listName, items: i.items.map((x) => ({ name: x.name, quantity: x.quantity ?? 1 })) },
    source,
  });
  return result(row, { list: listName, newList: !list, items: i.items.map((x) => x.name), warnings: [] });
}

