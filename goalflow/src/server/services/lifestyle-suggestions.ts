import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { BUDGET_METHODS, CHORE_CATEGORIES, CURRENCIES, SHOP_CATEGORIES, TXN_KINDS } from "@/lib/constants";
import { monthStart } from "@/lib/domain/money";
import { isoDate } from "@/lib/validation/common";
import { ChoreSchema, ShoppingItemSchema } from "@/lib/validation/household";
import { MoneySettingsSchema, SavingsGoalSchema } from "@/lib/validation/money";
import { DestinationSchema, TripItemSchema, TripSchema } from "@/lib/validation/travel";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { createChore, createChores, createShoppingList, requireHousehold } from "./household";
import { applyMethodToCategories, createSavingsGoal, createTransaction, moneySetup, MoneyError, saveMoneySettings } from "./money";
import { addTripItem, createDestination, createTrip, listDestinations } from "./travel";

/**
 * Proposals the assistant makes for Lifestyle: record an expense or income, add a household chore,
 * or put items on a shopping list. Nothing happens until the person accepts in GoalFlow.
 */
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const money = z.number().positive().max(1e11);

const ScheduledChore = z.object({
  title: z.string().trim().min(1).max(120),
  category: z.enum(CHORE_CATEGORIES),
  minutes: z.number().int().min(1).max(1440).nullable(),
  repeat: z.enum(["day", "week", "month"]),
  every: z.number().int().min(1).max(12),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
  assigneeId: z.string().uuid().nullable(),
  assigneeName: z.string().max(80).nullable(),
});

export const LifestylePayloadSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("money"),
    kind: z.enum(TXN_KINDS),
    amount: z.number().positive().max(1e11),
    currency: z.enum(CURRENCIES),
    categoryId: z.string().uuid().nullable(),
    categoryName: z.string().max(60).nullable(),
    title: z.string().trim().max(120),
    date: isoDate,
  }),
  z.object({
    action: z.literal("chore"),
    title: z.string().trim().min(1).max(120),
    startDate: isoDate,
    repeat: z.enum(["none", "day", "week", "month"]),
    weekdays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
    dueTime: hhmm.nullable(),
    assigneeId: z.string().uuid().nullable(),
    assigneeName: z.string().max(80).nullable(),
  }),
  z.object({
    action: z.literal("budget"),
    monthlyIncome: money,
    currency: z.enum(CURRENCIES),
    method: z.enum(BUDGET_METHODS).exclude(["none", "custom"]),
    month: isoDate,
    /** For display: what each part comes to. */
    split: z.object({ needs: z.number(), wants: z.number(), savings: z.number() }),
  }),
  z.object({
    action: z.literal("savings"),
    name: z.string().trim().min(1).max(120),
    emoji: z.string().max(16).default("🐷"),
    targetAmount: money,
    currency: z.enum(CURRENCIES),
    targetDate: isoDate.nullable(),
    monthlyContribution: money.nullable(),
  }),
  z.object({
    action: z.literal("chores"),
    name: z.string().max(80),
    startDate: isoDate,
    chores: z.array(ScheduledChore).min(1).max(30),
  }),
  z.object({
    action: z.literal("trip"),
    title: z.string().trim().min(1).max(120),
    emoji: z.string().max(16).default("✈️"),
    destinationId: z.string().uuid().nullable(),
    destinationName: z.string().trim().min(1).max(120),
    country: z.string().max(80).default(""),
    startDate: isoDate,
    endDate: isoDate,
    travelers: z.number().int().min(1).max(50).default(1),
    budget: money.nullable(),
    currency: z.enum(CURRENCIES),
    packing: z.boolean().default(true),
    plans: z.array(z.object({ date: isoDate, title: z.string().trim().min(1).max(200), time: hhmm.nullable().default(null) })).max(60).default([]),
  }),
  z.object({
    action: z.literal("shopping"),
    /** Null: start a new list. */
    listId: z.string().uuid().nullable(),
    listName: z.string().trim().min(1).max(80),
    items: z
      .array(z.object({ name: z.string().trim().min(1).max(120), quantity: z.number().positive().max(10000).default(1), unit: z.string().max(20).default(""), category: z.enum(SHOP_CATEGORIES).default("groceries") }))
      .min(1)
      .max(40),
  }),
]);
export type LifestylePayload = z.infer<typeof LifestylePayloadSchema>;

export type LifestyleResult = { kind: "lifestyle"; action: LifestylePayload["action"]; id: string };

const yes = (v: boolean) => (v ? "on" : "false");

/** Runs an accepted Lifestyle proposal. Each step re-checks access, so a stale proposal fails safely. */
export async function applyLifestyle(userId: string, p: LifestylePayload, tx: Executor): Promise<LifestyleResult> {
  if (p.action === "money") {
    if (p.categoryId) {
      const [c] = await tx.select({ id: s.moneyCategories.id }).from(s.moneyCategories).where(and(eq(s.moneyCategories.id, p.categoryId), eq(s.moneyCategories.userId, userId)));
      if (!c) throw new MoneyError("That category no longer exists.");
    }
    const t = await createTransaction(userId, { kind: p.kind, amount: p.amount, currency: p.currency, categoryId: p.categoryId, date: p.date, title: p.title, note: "", paymentMethod: null });
    return { kind: "lifestyle", action: "money", id: t.id };
  }
  if (p.action === "chore") {
    const input = ChoreSchema.parse({
      title: p.title,
      startDate: p.startDate,
      dueTime: p.dueTime,
      assigneeId: p.assigneeId,
      remind: false,
      repeatUnit: p.repeat === "none" ? null : p.repeat,
      repeatEvery: 1,
      weekdays: p.repeat === "week" ? p.weekdays : [],
    });
    const c = await createChore(userId, input);
    return { kind: "lifestyle", action: "chore", id: c.id };
  }
  if (p.action === "budget") {
    const cur = await moneySetup(userId);
    await saveMoneySettings(
      userId,
      MoneySettingsSchema.parse({ currency: p.currency, monthlyIncome: p.monthlyIncome, method: p.method, carryOver: yes(cur.carryOver), rates: cur.rates }),
    );
    await applyMethodToCategories(userId, monthStart(p.month));
    return { kind: "lifestyle", action: "budget", id: userId };
  }
  if (p.action === "savings") {
    const g = await createSavingsGoal(
      userId,
      SavingsGoalSchema.parse({ name: p.name, emoji: p.emoji, currency: p.currency, targetAmount: p.targetAmount, targetDate: p.targetDate ?? "", monthlyContribution: p.monthlyContribution ?? "", linkGoal: false }),
      p.targetDate ?? new Date().toISOString().slice(0, 10),
    );
    return { kind: "lifestyle", action: "savings", id: g.id };
  }
  if (p.action === "chores") {
    const made = await createChores(
      userId,
      p.chores.map((c) =>
        ChoreSchema.parse({ title: c.title, category: c.category, estimatedMinutes: c.minutes, startDate: p.startDate, assigneeId: c.assigneeId, remind: false, repeatUnit: c.repeat, repeatEvery: c.every, weekdays: c.repeat === "week" ? c.weekdays : [] }),
      ),
    );
    return { kind: "lifestyle", action: "chores", id: made[0]!.id };
  }
  if (p.action === "trip") {
    let destinationId = p.destinationId;
    if (destinationId) {
      const { destinations } = await listDestinations(userId);
      if (!destinations.some((d) => d.id === destinationId)) destinationId = null;
    }
    if (!destinationId) {
      const d = await createDestination(userId, DestinationSchema.parse({ name: p.destinationName, country: p.country, emoji: p.emoji, status: "planning", currency: p.currency, shared: false }));
      destinationId = d.id;
    }
    const t = await createTrip(
      userId,
      TripSchema.parse({ title: p.title, emoji: p.emoji, destinationId, startDate: p.startDate, endDate: p.endDate, travelers: p.travelers, currency: p.currency, budget: p.budget ?? "", shared: false }),
      { packing: p.packing },
    );
    for (const plan of p.plans) if (plan.date >= p.startDate && plan.date <= p.endDate) await addTripItem(userId, t.id, TripItemSchema.parse({ kind: "plan", title: plan.title, date: plan.date, time: plan.time ?? "" }));
    return { kind: "lifestyle", action: "trip", id: t.id };
  }
  const ctx = await requireHousehold(userId);
  const items = p.items.map((i) => ShoppingItemSchema.parse({ name: i.name, quantity: i.quantity, unit: i.unit, category: i.category }));
  if (p.listId) {
    const [l] = await db()
      .select()
      .from(s.shoppingLists)
      .where(and(eq(s.shoppingLists.id, p.listId), eq(s.shoppingLists.householdId, ctx.household.id), isNull(s.shoppingLists.completedAt), isNull(s.shoppingLists.archivedAt)));
    if (l) {
      const [{ n } = { n: 0 }] = await db().select({ n: sql<number>`coalesce(max(${s.shoppingItems.sortOrder}), 0)::int` }).from(s.shoppingItems).where(eq(s.shoppingItems.listId, l.id));
      await db()
        .insert(s.shoppingItems)
        .values(items.map((i, k) => ({ ...i, listId: l.id, householdId: ctx.household.id, sortOrder: n + 1 + k })));
      return { kind: "lifestyle", action: "shopping", id: l.id };
    }
  }
  const l = await createShoppingList(userId, { name: p.listName, emoji: "🛒", shopOn: null, isTemplate: false, startDate: null, repeatUnit: null, repeatEvery: 1, weekdays: [], monthDay: null, endDate: null }, items);
  return { kind: "lifestyle", action: "shopping", id: l.id };
}
