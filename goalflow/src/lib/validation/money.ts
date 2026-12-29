import { z } from "zod";
import {
  BUDGET_BUCKETS,
  BUDGET_METHODS,
  CURRENCIES,
  HABIT_COLORS,
  PAYMENT_METHODS,
  REPEAT_UNITS,
  SAVINGS_PRIORITIES,
  TXN_KINDS,
} from "@/lib/constants";
import { checkbox, isoDate, optionalNumber, optionalUuid, trimmed } from "./common";

const MAX_AMOUNT = 1_000_000_000_000;
const amount = z.coerce
  .number({ message: "Enter an amount" })
  .refine(Number.isFinite, "Enter an amount")
  .refine((v) => v > 0, "Must be more than 0")
  .refine((v) => v < MAX_AMOUNT, "That amount is too large")
  .transform((v) => Math.round(v * 100) / 100);
const optionalAmount = optionalNumber.refine((v) => v === null || (v >= 0 && v < MAX_AMOUNT), "Must be 0 or more").transform((v) => (v === null ? null : Math.round(v * 100) / 100));
const optionalDate = isoDate.optional().nullable().or(z.literal("")).transform((v) => v || null);
const currency = z.enum(CURRENCIES, { message: "Pick a currency" });
const paymentMethod = z.enum(PAYMENT_METHODS).optional().nullable().or(z.literal("")).transform((v) => v || null);

export const TransactionSchema = z.object({
  kind: z.enum(TXN_KINDS),
  amount,
  currency,
  categoryId: optionalUuid,
  date: isoDate,
  title: trimmed(120).default(""),
  note: trimmed(2000).default(""),
  paymentMethod,
});
export type TransactionInput = z.infer<typeof TransactionSchema>;

export const CategorySchema = z.object({
  name: trimmed(60).min(1, "Name the category"),
  kind: z.enum(TXN_KINDS),
  emoji: trimmed(16).default("✨").transform((v) => v || "✨"),
  color: z.enum(HABIT_COLORS).default("violet"),
  bucket: z.enum(BUDGET_BUCKETS).optional().nullable().or(z.literal("")).transform((v) => v || null),
});
export type CategoryInput = z.infer<typeof CategorySchema>;

const pct = z.coerce.number().min(0, "0 to 100").max(100, "0 to 100");

export const MoneySettingsSchema = z
  .object({
    currency,
    monthlyIncome: optionalAmount,
    method: z.enum(BUDGET_METHODS),
    needs: pct.optional(),
    wants: pct.optional(),
    savings: pct.optional(),
    carryOver: checkbox,
    rates: z.record(z.string(), optionalNumber).default({}),
  })
  .refine((v) => v.method !== "custom" || Math.round((v.needs ?? 0) + (v.wants ?? 0) + (v.savings ?? 0)) === 100, {
    path: ["needs"],
    message: "The three parts must add up to 100%",
  })
  .transform(({ needs, wants, savings, rates, ...v }) => ({
    ...v,
    customSplit: v.method === "custom" ? { needs: needs ?? 0, wants: wants ?? 0, savings: savings ?? 0 } : null,
    rates: Object.fromEntries(
      Object.entries(rates)
        .filter(([k, r]) => (CURRENCIES as readonly string[]).includes(k) && k !== v.currency && r !== null && r > 0)
        .map(([k, r]) => [k, r as number]),
    ),
  }));
export type MoneySettingsInput = z.infer<typeof MoneySettingsSchema>;

export const BudgetLimitSchema = z.object({
  categoryId: z.string().uuid(),
  month: isoDate,
  /** Empty clears the limit from this month on. */
  amount: optionalAmount,
});

export const SavingsGoalSchema = z.object({
  name: trimmed(120).min(1, "Name the goal"),
  emoji: trimmed(16).default("🐷").transform((v) => v || "🐷"),
  color: z.enum(HABIT_COLORS).default("green"),
  currency,
  targetAmount: amount,
  savedAmount: optionalAmount.transform((v) => v ?? 0),
  targetDate: optionalDate,
  monthlyContribution: optionalAmount,
  priority: z.enum(SAVINGS_PRIORITIES).default("medium"),
  notes: trimmed(2000).default(""),
  /** Also track it in the goal hierarchy (creates or keeps a yearly goal in step). */
  linkGoal: checkbox,
});
export type SavingsGoalInput = z.infer<typeof SavingsGoalSchema>;

export const ContributionSchema = z.object({
  amount: z.coerce.number().refine((v) => Number.isFinite(v) && v !== 0, "Enter an amount").refine((v) => Math.abs(v) < MAX_AMOUNT, "That amount is too large").transform((v) => Math.round(v * 100) / 100),
  date: isoDate,
  /** Record the money as a "Savings" expense so the balance shows it set aside. */
  record: checkbox,
});

export const BillSchema = z
  .object({
    name: trimmed(120).min(1, "Name the bill"),
    emoji: trimmed(16).default("🧾").transform((v) => v || "🧾"),
    amount,
    currency,
    categoryId: optionalUuid,
    repeatUnit: z.enum(REPEAT_UNITS),
    repeatEvery: z.coerce.number().int("Whole numbers only").min(1, "At least 1").max(365, "At most 365"),
    weekdays: z.array(z.coerce.number().int().min(1).max(7)).optional().default([]),
    monthDay: optionalNumber.refine((v) => v === null || (Number.isInteger(v) && v >= 1 && v <= 31), "1 to 31"),
    startDate: isoDate,
    endDate: optionalDate,
    remindDaysBefore: optionalNumber.refine((v) => v === null || (Number.isInteger(v) && v >= 0 && v <= 30), "0 to 30 days"),
    paymentMethod,
    notes: trimmed(2000).default(""),
  })
  .refine((b) => !b.endDate || b.endDate >= b.startDate, { path: ["endDate"], message: "Ends before it starts" });
export type BillInput = z.infer<typeof BillSchema>;

export const PayBillSchema = z.object({
  amount,
  date: isoDate,
  paymentMethod,
});
