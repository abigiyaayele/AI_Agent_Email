"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { CURRENCIES } from "@/lib/constants";
import { todayIn } from "@/lib/domain/periods";
import { fieldErrors, formToObject, isoDate, type ActionResult } from "@/lib/validation/common";
import {
  BillSchema,
  BudgetLimitSchema,
  CategorySchema,
  ContributionSchema,
  MoneySettingsSchema,
  PayBillSchema,
  SavingsGoalSchema,
  TransactionSchema,
} from "@/lib/validation/money";
import { requireAuth } from "@/server/auth/session";
import {
  applyMethodToCategories,
  contributeToSavings,
  createBill,
  createCategory,
  createSavingsGoal,
  createTransaction,
  deleteBill,
  deleteSavingsGoal,
  deleteTransaction,
  MoneyError,
  payBill,
  saveMoneySettings,
  setBillArchived,
  setBudgetLimit,
  setCategoryArchived,
  setSavingsGoalArchived,
  skipBill,
  updateBill,
  updateCategory,
  updateSavingsGoal,
  updateTransaction,
} from "@/server/services/money";

const id = z.string().uuid();
const INVALID = "Please fix the highlighted fields.";

function moneyError(err: unknown): Extract<ActionResult, { ok: false }> {
  if (err instanceof MoneyError) return { ok: false, error: err.message, fieldErrors: err.field ? { [err.field]: err.message } : undefined };
  throw err;
}

function revalidate() {
  revalidatePath("/lifestyle", "layout");
  revalidatePath("/dashboard");
  revalidatePath("/today");
}

async function run<T>(fn: () => Promise<T>, message: string, extra?: () => void): Promise<ActionResult> {
  try {
    await fn();
  } catch (err) {
    return moneyError(err);
  }
  revalidate();
  extra?.();
  return { ok: true, message };
}

// ---------------------------------------------------------------- transactions

export async function saveTransactionAction(txnId: string | null, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = TransactionSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(
    () => (txnId ? updateTransaction(user.id, id.parse(txnId), parsed.data) : createTransaction(user.id, parsed.data)),
    txnId ? "Saved." : parsed.data.kind === "income" ? "Income added." : "Expense added.",
  );
}

export async function deleteTransactionAction(txnId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  return run(() => deleteTransaction(user.id, id.parse(txnId)), "Deleted.");
}

// ---------------------------------------------------------------- categories

export async function saveCategoryAction(categoryId: string | null, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = CategorySchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => (categoryId ? updateCategory(user.id, id.parse(categoryId), parsed.data) : createCategory(user.id, parsed.data)), categoryId ? "Category saved." : "Category added.");
}

export async function archiveCategoryAction(categoryId: string, archived: boolean): Promise<ActionResult> {
  const { user } = await requireAuth();
  return run(() => setCategoryArchived(user.id, id.parse(categoryId), archived), archived ? "Category hidden." : "Category restored.");
}

// ---------------------------------------------------------------- settings and budgets

export async function saveMoneySettingsAction(_prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const form = formToObject(fd);
  const rates: Record<string, string> = {};
  for (const c of CURRENCIES) if (typeof form[`rate_${c}`] === "string") rates[c] = form[`rate_${c}`] as string;
  const parsed = MoneySettingsSchema.safeParse({ ...form, rates });
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => saveMoneySettings(user.id, parsed.data), "Settings saved.");
}

export async function setBudgetLimitAction(input: { categoryId: string; month: string; amount: string | number | null }): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = BudgetLimitSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid amount." };
  return run(() => setBudgetLimit(user.id, parsed.data.categoryId, parsed.data.month, parsed.data.amount), "Budget saved.");
}

export async function applyBudgetMethodAction(month: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  return run(() => applyMethodToCategories(user.id, isoDate.parse(month)), "Category budgets filled in from your plan.");
}

// ---------------------------------------------------------------- savings goals

export async function saveSavingsGoalAction(goalId: string | null, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user, prefs } = await requireAuth();
  const parsed = SavingsGoalSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  const today = todayIn(prefs.timezone);
  return run(
    () => (goalId ? updateSavingsGoal(user.id, id.parse(goalId), parsed.data, today) : createSavingsGoal(user.id, parsed.data, today)),
    goalId ? "Savings goal saved." : "Savings goal added.",
    () => revalidatePath("/goals", "layout"),
  );
}

export async function contributeAction(goalId: string, _prev: unknown, fd: FormData): Promise<ActionResult<{ completed: boolean }>> {
  const { user } = await requireAuth();
  const form = formToObject(fd);
  const parsed = ContributionSchema.safeParse({ ...form, amount: form.direction === "out" ? -Number(form.amount) : form.amount });
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  let completed = false;
  try {
    const r = await contributeToSavings(user.id, id.parse(goalId), parsed.data);
    completed = r.justCompleted;
  } catch (err) {
    return moneyError(err);
  }
  revalidate();
  revalidatePath("/goals", "layout");
  return { ok: true, message: completed ? "Goal reached! 🎉" : "Saved.", data: { completed } };
}

export async function archiveSavingsGoalAction(goalId: string, archived: boolean): Promise<ActionResult> {
  const { user } = await requireAuth();
  return run(() => setSavingsGoalArchived(user.id, id.parse(goalId), archived), archived ? "Archived." : "Restored.");
}

export async function deleteSavingsGoalAction(goalId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  return run(() => deleteSavingsGoal(user.id, id.parse(goalId)), "Deleted.");
}

// ---------------------------------------------------------------- bills

export async function saveBillAction(billId: string | null, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = BillSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => (billId ? updateBill(user.id, id.parse(billId), parsed.data) : createBill(user.id, parsed.data)), billId ? "Bill saved." : "Bill added.");
}

export async function payBillAction(billId: string, _prev: unknown, fd: FormData): Promise<ActionResult> {
  const { user } = await requireAuth();
  const parsed = PayBillSchema.safeParse(formToObject(fd));
  if (!parsed.success) return { ok: false, error: INVALID, fieldErrors: fieldErrors(parsed.error) };
  return run(() => payBill(user.id, id.parse(billId), parsed.data), "Marked as paid.");
}

export async function skipBillAction(billId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  return run(() => skipBill(user.id, id.parse(billId)), "Skipped this time.");
}

export async function archiveBillAction(billId: string, archived: boolean): Promise<ActionResult> {
  const { user } = await requireAuth();
  return run(() => setBillArchived(user.id, id.parse(billId), archived), archived ? "Bill stopped." : "Bill restored.");
}

export async function deleteBillAction(billId: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  return run(() => deleteBill(user.id, id.parse(billId)), "Deleted.");
}
