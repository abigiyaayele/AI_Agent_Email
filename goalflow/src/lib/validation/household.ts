import { z } from "zod";
import { CHORE_CATEGORIES, CURRENCIES, HABIT_COLORS, PRIORITY3, REPEAT_UNITS, SHOP_CATEGORIES } from "@/lib/constants";
import { checkbox, hhmm, isoDate, optionalNumber, optionalUuid, trimmed } from "./common";

const optionalDate = isoDate.optional().nullable().or(z.literal("")).transform((v) => v || null);
const optionalMoney = optionalNumber.refine((v) => v === null || (v >= 0 && v < 1e12), "Must be 0 or more").transform((v) => (v === null ? null : Math.round(v * 100) / 100));
const qty = (label: string) => z.coerce.number({ message: `Enter ${label}` }).refine((v) => Number.isFinite(v) && v >= 0 && v < 1e7, `Enter ${label}`);

export const HouseholdSchema = z.object({
  name: trimmed(80).min(1, "Name your home"),
  size: z.coerce.number().int("Whole number").min(1, "At least 1").max(50, "At most 50"),
  currency: z.enum(CURRENCIES),
  budgetTotal: optionalMoney,
  budgetGroceries: optionalMoney,
  budgetCleaning: optionalMoney,
  budgetMaintenance: optionalMoney,
});
export type HouseholdInput = z.infer<typeof HouseholdSchema>;

export const MemberSchema = z.object({
  name: trimmed(60).min(1, "Add a name"),
  color: z.enum(HABIT_COLORS).default("sky"),
});

/** Repeat fields shared by chores and shopping templates. `repeatUnit` "" means it doesn't repeat. */
const repeatFields = {
  repeatUnit: z.enum(REPEAT_UNITS).optional().nullable().or(z.literal("")).or(z.literal("none")).transform((v) => (v && v !== "none" ? v : null)),
  repeatEvery: z.coerce.number().int("Whole numbers only").min(1, "At least 1").max(365, "At most 365").default(1),
  weekdays: z.array(z.coerce.number().int().min(1).max(7)).optional().default([]),
  monthDay: optionalNumber.refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 31), "1 to 31"),
  endDate: optionalDate,
};

export const ChoreSchema = z
  .object({
    title: trimmed(120).min(1, "Name the chore"),
    description: trimmed(2000).default(""),
    category: z.enum(CHORE_CATEGORIES).default("cleaning"),
    priority: z.enum(PRIORITY3).default("medium"),
    estimatedMinutes: optionalNumber.refine((v) => v === null || (Number.isInteger(v) && v > 0 && v <= 1440), "1 to 1440 minutes"),
    startDate: isoDate,
    dueTime: hhmm.optional().nullable().or(z.literal("")).transform((v) => v || null),
    assigneeId: optionalUuid,
    remind: checkbox,
    notes: trimmed(2000).default(""),
    ...repeatFields,
  })
  .refine((c) => !c.endDate || c.endDate >= c.startDate, { path: ["endDate"], message: "Ends before it starts" });
export type ChoreInput = z.infer<typeof ChoreSchema>;

export const ShoppingListSchema = z
  .object({
    name: trimmed(80).min(1, "Name the list"),
    emoji: trimmed(16).default("🛒").transform((v) => v || "🛒"),
    shopOn: optionalDate,
    isTemplate: checkbox,
    startDate: optionalDate,
    ...repeatFields,
  })
  .refine((l) => !l.isTemplate || (l.repeatUnit && l.startDate), { path: ["repeatUnit"], message: "Choose how often to make this list" });
export type ShoppingListInput = z.infer<typeof ShoppingListSchema>;

export const ShoppingItemSchema = z.object({
  name: trimmed(120).min(1, "Name the item"),
  category: z.enum(SHOP_CATEGORIES).default("groceries"),
  quantity: qty("a quantity").default(1),
  unit: trimmed(20).default(""),
  estimatedPrice: optionalMoney,
  actualPrice: optionalMoney,
  purchasedOn: optionalDate,
  priority: z.enum(PRIORITY3).default("medium"),
  notes: trimmed(500).default(""),
  inventoryId: optionalUuid,
});
export type ShoppingItemInput = z.infer<typeof ShoppingItemSchema>;

export const InventorySchema = z.object({
  name: trimmed(120).min(1, "Name the item"),
  category: z.enum(SHOP_CATEGORIES).default("groceries"),
  quantity: qty("how many you have"),
  unit: trimmed(20).default(""),
  minQuantity: qty("the minimum"),
  repeatUnit: repeatFields.repeatUnit,
  repeatEvery: repeatFields.repeatEvery,
  lastPurchased: optionalDate,
  estimatedCost: optionalMoney,
  notes: trimmed(500).default(""),
});
export type InventoryInput = z.infer<typeof InventorySchema>;
