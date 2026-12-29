import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { CURRENCIES, TXN_KINDS } from "@/lib/constants";
import { isoDate } from "@/lib/validation/common";
import { ChoreSchema, ShoppingItemSchema } from "@/lib/validation/household";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { createChore, createShoppingList, requireHousehold } from "./household";
import { createTransaction, MoneyError } from "./money";

/**
 * Proposals the assistant makes for Lifestyle: record an expense or income, add a household chore,
 * or put items on a shopping list. Nothing happens until the person accepts in GoalFlow.
 */
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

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
    action: z.literal("shopping"),
    /** Null: start a new list. */
    listId: z.string().uuid().nullable(),
    listName: z.string().trim().min(1).max(80),
    items: z.array(z.object({ name: z.string().trim().min(1).max(120), quantity: z.number().positive().max(10000).default(1) })).min(1).max(40),
  }),
]);
export type LifestylePayload = z.infer<typeof LifestylePayloadSchema>;

export type LifestyleResult = { kind: "lifestyle"; action: LifestylePayload["action"]; id: string };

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
  const ctx = await requireHousehold(userId);
  const items = p.items.map((i) => ShoppingItemSchema.parse({ name: i.name, quantity: i.quantity }));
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
