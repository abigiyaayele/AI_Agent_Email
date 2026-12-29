import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BillSchema, MoneySettingsSchema, SavingsGoalSchema, TransactionSchema } from "@/lib/validation/money";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { exportUserData } from "@/server/services/account";
import {
  applyMethodToCategories,
  billsDueBy,
  budgetOverview,
  categoryIdsByName,
  contributeToSavings,
  createBill,
  createSavingsGoal,
  createTransaction,
  deleteTransaction,
  listCategories,
  listTransactions,
  MoneyError,
  moneyOverview,
  moneySetup,
  payBill,
  saveMoneySettings,
  sendBillReminders,
  setBudgetLimit,
  updateTransaction,
} from "@/server/services/money";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const TODAY = "2027-01-15";
const txn = (over: Record<string, unknown>) => TransactionSchema.parse({ kind: "expense", amount: 100, currency: "ETB", date: TODAY, ...over });

describe("money & budgeting", () => {
  it("sets up starter categories once, even when asked twice at the same time", async () => {
    const u = await makeUser();
    await Promise.all([moneySetup(u.id), moneySetup(u.id)]);
    const cats = await listCategories(u.id);
    expect(cats.filter((c) => c.name === "Salary")).toHaveLength(1);
    expect(cats.length).toBe(14);
  });

  it("records, edits and deletes transactions and refuses another person's category or the wrong kind", async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await moneySetup(a.id);
    await moneySetup(b.id);
    const ids = await categoryIdsByName(a.id, ["Rent", "Salary"]);
    const bIds = await categoryIdsByName(b.id, ["Rent"]);
    const t = await createTransaction(a.id, txn({ amount: 12000, categoryId: ids.get("rent"), title: "January rent" }));
    await expect(createTransaction(a.id, txn({ categoryId: bIds.get("rent") }))).rejects.toThrow(MoneyError);
    await expect(createTransaction(a.id, txn({ categoryId: ids.get("salary") }))).rejects.toThrow("Pick an expense category.");
    await updateTransaction(a.id, t.id, txn({ amount: 12500, categoryId: ids.get("rent") }));
    await expect(updateTransaction(b.id, t.id, txn({ amount: 1 }))).rejects.toThrow("Transaction not found.");
    expect((await listTransactions(a.id))[0]!.amount).toBe(12500);
    expect(await listTransactions(b.id)).toHaveLength(0);
    await expect(deleteTransaction(b.id, t.id)).rejects.toThrow("Transaction not found.");
    await deleteTransaction(a.id, t.id);
    expect(await listTransactions(a.id)).toHaveLength(0);
  });

  it("tracks budgets with carry-over, fills limits from 50/30/20 and alerts once at 80% and once when over", async () => {
    const u = await makeUser();
    await saveMoneySettings(u.id, MoneySettingsSchema.parse({ currency: "ETB", monthlyIncome: 30000, method: "50_30_20", carryOver: "on", rates: { USD: 155 } }));
    const ids = await categoryIdsByName(u.id, ["Food and groceries", "Entertainment"]);
    const food = ids.get("food and groceries")!;
    await setBudgetLimit(u.id, food, "2026-12-01", 5000);
    await createTransaction(u.id, txn({ amount: 3000, categoryId: food, date: "2026-12-10" }));
    // January: 5,000 limit plus 2,000 carried over.
    await createTransaction(u.id, txn({ amount: 4000, categoryId: food }));
    let b = await budgetOverview(u.id, TODAY);
    let line = b.lines.find((l) => l.category.id === food)!;
    expect(line).toMatchObject({ limit: 5000, carried: 2000, available: 7000, spent: 4000, state: "ok" });
    await createTransaction(u.id, txn({ amount: 10, currency: "USD", categoryId: food })); // 1,550 ETB → 5,550 of 7,000
    await createTransaction(u.id, txn({ amount: 100, categoryId: food })); // 5,650: 81%
    let alerts = await db().select().from(s.notifications).where(eq(s.notifications.userId, u.id));
    expect(alerts.map((n) => n.fireKey)).toEqual([`budget:${food}:2027-01-01:near`]);
    await createTransaction(u.id, txn({ amount: 50, categoryId: food })); // still "near": no second alert
    await createTransaction(u.id, txn({ amount: 2000, categoryId: food }));
    alerts = await db().select().from(s.notifications).where(eq(s.notifications.userId, u.id));
    expect(alerts.map((n) => n.title).sort()).toEqual(["🛒 Food and groceries is close to its budget", "🛒 Over budget: Food and groceries"]);
    b = await budgetOverview(u.id, TODAY);
    line = b.lines.find((l) => l.category.id === food)!;
    expect(line.state).toBe("over");

    await applyMethodToCategories(u.id, "2027-02-01");
    const feb = await budgetOverview(u.id, "2027-02-01");
    const needs = feb.buckets.find((x) => x.bucket === "needs")!;
    expect(needs.target).toBe(15000);
    // Food was the only "needs" spending in the last three months, so it gets the whole needs share.
    expect(feb.lines.find((l) => l.category.id === food)!.limit).toBe(15000);
    expect(feb.lines.find((l) => l.category.id === ids.get("entertainment"))!.limit).toBeGreaterThan(0);
  });

  it("keeps a savings goal and its goal in the hierarchy in step, and undoes a deleted deposit", async () => {
    const u = await makeUser();
    await moneySetup(u.id);
    const g = await createSavingsGoal(u.id, SavingsGoalSchema.parse({ name: "New MacBook", currency: "ETB", targetAmount: 120000, savedAmount: 20000, targetDate: "2027-12-31", linkGoal: "on" }), TODAY);
    const [goal] = await db().select().from(s.goals).where(eq(s.goals.id, g.goalId!));
    expect(goal).toMatchObject({ title: "New MacBook", level: "year", category: "finances", metricType: "numeric", unit: "ETB", targetValue: 120000, currentValue: 20000 });

    await contributeToSavings(u.id, g.id, { amount: 10000, date: TODAY, record: true });
    const [t] = await listTransactions(u.id);
    expect(t).toMatchObject({ kind: "expense", amount: 10000, savingsGoalId: g.id });
    let [row] = await db().select().from(s.savingsGoals).where(eq(s.savingsGoals.id, g.id));
    expect(row!.savedAmount).toBe(30000);
    expect((await db().select().from(s.goals).where(eq(s.goals.id, g.goalId!)))[0]!.currentValue).toBe(30000);

    await deleteTransaction(u.id, t!.id);
    [row] = await db().select().from(s.savingsGoals).where(eq(s.savingsGoals.id, g.id));
    expect(row!.savedAmount).toBe(20000);

    const r = await contributeToSavings(u.id, g.id, { amount: 100000, date: TODAY, record: false });
    expect(r.justCompleted).toBe(true);
    expect((await db().select().from(s.goals).where(eq(s.goals.id, g.goalId!)))[0]!.status).toBe("completed");
    const o = await moneyOverview(u.id, TODAY);
    expect(o.savingsTotal).toBe(120000);
  });

  it("moves bills on when paid, lists them on My Day and reminds once per due date", async () => {
    const u = await makeUser("Africa/Addis_Ababa");
    await moneySetup(u.id);
    const ids = await categoryIdsByName(u.id, ["Utilities"]);
    const bill = await createBill(u.id, BillSchema.parse({ name: "Internet", amount: 1500, currency: "ETB", categoryId: ids.get("utilities"), repeatUnit: "month", repeatEvery: 1, startDate: "2027-01-16", remindDaysBefore: 2 }));
    expect(bill.nextDue).toBe("2027-01-16");
    expect(await billsDueBy(u.id, TODAY)).toHaveLength(0);
    expect(await billsDueBy(u.id, "2027-01-16")).toHaveLength(1);

    const now = new Date("2027-01-14T09:00:00Z");
    expect(await sendBillReminders(now)).toBe(1);
    expect(await sendBillReminders(now)).toBe(0);

    await payBill(u.id, bill.id, { amount: 1500, date: TODAY, paymentMethod: "mobile_money" });
    const [after] = await db().select().from(s.bills).where(eq(s.bills.id, bill.id));
    expect(after).toMatchObject({ lastPaidOn: "2027-01-16", nextDue: "2027-02-16" });
    const [paid] = await listTransactions(u.id);
    expect(paid).toMatchObject({ amount: 1500, billId: bill.id, categoryId: ids.get("utilities"), paymentMethod: "mobile_money" });

    const other = await makeUser();
    await expect(payBill(other.id, bill.id, { amount: 1, date: TODAY, paymentMethod: null })).rejects.toThrow("Bill not found.");
  });

  it("includes money in the data export and removes it with the account", async () => {
    const u = await makeUser();
    await createTransaction(u.id, txn({ amount: 50 }));
    const data = await exportUserData(u.id);
    expect(data.money.transactions).toHaveLength(1);
    expect(data.money.categories.length).toBeGreaterThan(0);
    await db().delete(s.users).where(eq(s.users.id, u.id));
    expect(await db().select().from(s.moneyTransactions).where(and(eq(s.moneyTransactions.userId, u.id)))).toHaveLength(0);
  });
});
