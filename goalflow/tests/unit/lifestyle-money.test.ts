import { describe, expect, it } from "vitest";
import { availableThisMonth, billStatus, bucketTargets, budgetState, byCategory, dueLabel, formatMoney, monthlyTrend, projectedFinish, savingsProgress, toBase, totals, viewRange } from "@/lib/domain/money";
import { describeRepeat, firstDateFrom, nextDate, repeatDates } from "@/lib/domain/repeat";

describe("flexible repeats", () => {
  it("handles every N days, including every 2 days for bread and milk", () => {
    expect(repeatDates({ unit: "day", every: 2, start: "2027-01-01" }, "2027-01-01", "2027-01-08")).toEqual(["2027-01-01", "2027-01-03", "2027-01-05", "2027-01-07"]);
    expect(repeatDates({ unit: "day", every: 1, start: "2027-01-01" }, "2027-01-30", "2027-02-01")).toEqual(["2027-01-30", "2027-01-31", "2027-02-01"]);
  });

  it("handles weekly on chosen days and every two weeks", () => {
    // 2027-01-02 is a Saturday.
    expect(repeatDates({ unit: "week", every: 1, weekdays: [6], start: "2027-01-01" }, "2027-01-01", "2027-01-20")).toEqual(["2027-01-02", "2027-01-09", "2027-01-16"]);
    expect(repeatDates({ unit: "week", every: 2, start: "2027-01-04" }, "2027-01-01", "2027-02-10")).toEqual(["2027-01-04", "2027-01-18", "2027-02-01"]);
    expect(repeatDates({ unit: "week", every: 1, weekdays: [1, 4], start: "2027-01-06" }, "2027-01-01", "2027-01-14")).toEqual(["2027-01-07", "2027-01-11", "2027-01-14"]);
  });

  it("handles every 1, 3 and 6 months, keeping month-end dates inside short months", () => {
    expect(repeatDates({ unit: "month", every: 1, monthDay: 31, start: "2027-01-31" }, "2027-01-01", "2027-04-30")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(repeatDates({ unit: "month", every: 3, start: "2027-01-15" }, "2027-01-01", "2027-12-31")).toEqual(["2027-01-15", "2027-04-15", "2027-07-15", "2027-10-15"]);
    expect(repeatDates({ unit: "month", every: 6, start: "2027-03-01" }, "2027-01-01", "2028-12-31")).toEqual(["2027-03-01", "2027-09-01", "2028-03-01", "2028-09-01"]);
  });

  it("handles yearly, end dates and the next date after a given day", () => {
    expect(repeatDates({ unit: "year", every: 1, start: "2028-02-29" }, "2028-01-01", "2030-12-31")).toEqual(["2028-02-29", "2029-02-28", "2030-02-28"]);
    expect(repeatDates({ unit: "week", every: 1, start: "2027-01-04", end: "2027-01-20" }, "2027-01-01", "2027-03-01")).toEqual(["2027-01-04", "2027-01-11", "2027-01-18"]);
    expect(nextDate({ unit: "month", every: 1, start: "2027-01-10" }, "2027-01-10")).toBe("2027-02-10");
    expect(nextDate({ unit: "month", every: 1, start: "2027-01-10", end: "2027-01-31" }, "2027-01-10")).toBeNull();
    expect(firstDateFrom({ unit: "month", every: 6, start: "2027-01-10" }, "2027-01-10")).toBe("2027-01-10");
    expect(nextDate({ unit: "year", every: 2, start: "2027-05-01" }, "2027-05-01")).toBe("2029-05-01");
  });

  it("describes repeats in plain language", () => {
    expect(describeRepeat({ unit: "week", every: 2, weekdays: [6] })).toBe("Every 2 weeks on Sat");
    expect(describeRepeat({ unit: "month", every: 3, monthDay: 15 })).toBe("Every 3 months on the 15th");
    expect(describeRepeat({ unit: "day", every: 1 })).toBe("Every day");
  });
});

describe("money", () => {
  const rates = { USD: 155 };
  it("converts with the person's rates and keeps currencies without one apart", () => {
    expect(toBase(10, "USD", "ETB", rates)).toBe(1550);
    expect(toBase(10, "EUR", "ETB", rates)).toBeNull();
    const t = totals(
      [
        { kind: "income", amount: 30000, currency: "ETB", date: "2027-01-01", categoryId: "a" },
        { kind: "expense", amount: 100, currency: "USD", date: "2027-01-02", categoryId: "b" },
        { kind: "expense", amount: 20, currency: "EUR", date: "2027-01-02", categoryId: "b" },
      ],
      "ETB",
      rates,
    );
    expect(t).toEqual({ income: 30000, expense: 15500, net: 14500, unconverted: { EUR: -20 } });
  });

  it("formats ETB and USD", () => {
    expect(formatMoney(12500, "ETB")).toBe("12,500 ETB");
    expect(formatMoney(1250.5, "USD")).toBe("$1,250.50");
    expect(formatMoney(-30, "USD")).toBe("−$30");
    expect(formatMoney(125000, "ETB", { compact: true })).toBe("125K ETB");
  });

  it("splits income by 50/30/20 and custom methods", () => {
    expect(bucketTargets("50_30_20", 30000, null)).toEqual({ needs: 15000, wants: 9000, savings: 6000 });
    expect(bucketTargets("custom", 10000, { needs: 60, wants: 25, savings: 15 })).toEqual({ needs: 6000, wants: 2500, savings: 1500 });
    expect(bucketTargets("none", 10000, null)).toBeNull();
  });

  it("warns at 80% and past the limit, and carries over only what was left", () => {
    expect(budgetState(700, 1000)).toBe("ok");
    expect(budgetState(800, 1000)).toBe("near");
    expect(budgetState(1001, 1000)).toBe("over");
    expect(budgetState(50, null)).toBe("none");
    expect(availableThisMonth(1000, true, 1000, 600)).toEqual({ carried: 400, available: 1400 });
    expect(availableThisMonth(1000, true, 1000, 1500)).toEqual({ carried: 0, available: 1000 });
    expect(availableThisMonth(1000, false, 1000, 600)).toEqual({ carried: 0, available: 1000 });
  });

  it("works out savings progress, the monthly amount needed and the finish date", () => {
    expect(savingsProgress(60000, 15000, "2027-06-30", "2027-01-10")).toEqual({ pct: 25, left: 45000, monthsLeft: 6, neededPerMonth: 7500 });
    expect(savingsProgress(100, 120, null, "2027-01-10")).toMatchObject({ pct: 100, left: 0, neededPerMonth: null });
    expect(projectedFinish(10000, 4000, 2000, "2027-01-10")).toBe("2027-04-10");
    expect(projectedFinish(10000, 4000, null, "2027-01-10")).toBeNull();
  });

  it("summarises by category and month, and labels bills by due date", () => {
    const txns = [
      { kind: "expense" as const, amount: 300, currency: "ETB", date: "2026-12-05", categoryId: "food" },
      { kind: "expense" as const, amount: 500, currency: "ETB", date: "2027-01-05", categoryId: "rent" },
      { kind: "expense" as const, amount: 200, currency: "ETB", date: "2027-01-06", categoryId: "food" },
      { kind: "income" as const, amount: 1000, currency: "ETB", date: "2027-01-01", categoryId: "salary" },
    ];
    expect(byCategory(txns, "ETB", {})).toEqual([
      { categoryId: "food", total: 500 },
      { categoryId: "rent", total: 500 },
    ]);
    expect(monthlyTrend(txns, "2027-01-15", 2, "ETB", {})).toEqual([
      { month: "2026-12", label: "Dec", income: 0, expense: 300 },
      { month: "2027-01", label: "Jan", income: 1000, expense: 700 },
    ]);
    expect(billStatus("2027-01-01", "2027-01-05")).toBe("overdue");
    expect(billStatus("2027-01-08", "2027-01-05")).toBe("due_soon");
    expect(billStatus("2027-02-08", "2027-01-05")).toBe("upcoming");
    expect(dueLabel("2027-01-05", "2027-01-05")).toBe("Due today");
    expect(dueLabel("2027-01-03", "2027-01-05")).toBe("2 days overdue");
    expect(viewRange("week", "2027-01-06", 1)).toMatchObject({ from: "2027-01-04", to: "2027-01-10" });
  });
});
