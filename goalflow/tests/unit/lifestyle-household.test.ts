import { describe, expect, it } from "vitest";
import { choreState, expectedBetween, fairSplit, listTotals, mainArea, replenishDate, spendByArea, stockState, timesPerWeek } from "@/lib/domain/household";
import { ChoreSchema, ShoppingListSchema } from "@/lib/validation/household";

const item = (over: Partial<Parameters<typeof listTotals>[0][number]>) => ({ quantity: 1, estimatedPrice: null, actualPrice: null, purchased: false, category: "groceries" as const, ...over });

describe("household chores", () => {
  it("tells overdue, today, this week, later and done apart", () => {
    expect(choreState("2027-01-01", "2027-01-05")).toBe("overdue");
    expect(choreState("2027-01-05", "2027-01-05")).toBe("today");
    expect(choreState("2027-01-10", "2027-01-05")).toBe("upcoming");
    expect(choreState("2027-01-20", "2027-01-05")).toBe("later");
    expect(choreState(null, "2027-01-05")).toBe("done");
  });

  it("works out how often a chore happens in a week", () => {
    expect(timesPerWeek({ unit: "day", every: 1 })).toBe(7);
    expect(timesPerWeek({ unit: "day", every: 2 })).toBe(3.5);
    expect(timesPerWeek({ unit: "week", every: 1, weekdays: [1, 4] })).toBe(2);
    expect(timesPerWeek({ unit: "week", every: 2 })).toBe(0.5);
    expect(timesPerWeek({ unit: "month", every: 1 })).toBeCloseTo(12 / 52, 3);
    expect(timesPerWeek({ unit: null, every: 1 })).toBe(0);
  });

  it("counts expected chores in a range from any repeat", () => {
    expect(expectedBetween({ repeat: { unit: "day", every: 1, start: "2027-01-01" }, nextDue: "2027-01-01", startDate: "2027-01-01" }, "2027-01-01", "2027-01-07")).toBe(7);
    expect(expectedBetween({ repeat: null, nextDue: "2027-01-03", startDate: "2027-01-03" }, "2027-01-01", "2027-01-07")).toBe(1);
    expect(expectedBetween({ repeat: null, nextDue: null, startDate: "2027-02-03" }, "2027-01-01", "2027-01-07")).toBe(0);
  });

  it("shares chores fairly, heaviest first", () => {
    const { assignment, load } = fairSplit(
      [
        { id: "dishes", minutesPerWeek: 140 },
        { id: "laundry", minutesPerWeek: 60 },
        { id: "bathroom", minutesPerWeek: 40 },
        { id: "trash", minutesPerWeek: 35 },
      ],
      [{ id: "a" }, { id: "b" }],
    );
    expect(assignment.get("dishes")).toBe("a");
    expect(assignment.get("laundry")).toBe("b");
    expect(assignment.get("bathroom")).toBe("b");
    expect(assignment.get("trash")).toBe("b");
    expect(load.get("a")).toBe(140);
    expect(load.get("b")).toBe(135);
    // Someone already carrying chores gets fewer new ones.
    expect(fairSplit([{ id: "x", minutesPerWeek: 10 }], [{ id: "a", load: 100 }, { id: "b" }]).assignment.get("x")).toBe("b");
  });

  it("reads a chore form, where no repeat means once", () => {
    const once = ChoreSchema.parse({ title: "Fix the tap", startDate: "2027-01-05", repeatUnit: "" });
    expect(once.repeatUnit).toBeNull();
    const weekly = ChoreSchema.parse({ title: "Laundry", startDate: "2027-01-05", repeatUnit: "week", repeatEvery: "1", weekdays: ["6"], estimatedMinutes: "60", remind: "on" });
    expect(weekly).toMatchObject({ repeatUnit: "week", weekdays: [6], estimatedMinutes: 60, remind: true });
    expect(ChoreSchema.safeParse({ title: "x", startDate: "2027-01-05", endDate: "2027-01-01" }).success).toBe(false);
    expect(ShoppingListSchema.safeParse({ name: "Monthly", isTemplate: "on" }).success).toBe(false);
  });
});

describe("shopping, spending and inventory", () => {
  it("totals a list: estimates for everything, what was paid for what was bought", () => {
    const t = listTotals([item({ estimatedPrice: 100, actualPrice: 120, purchased: true }), item({ estimatedPrice: 50, purchased: true }), item({ estimatedPrice: 30 })]);
    expect(t).toEqual({ estimated: 180, actual: 170, bought: 2, count: 3, pct: 67 });
    expect(listTotals([]).pct).toBe(0);
  });

  it("puts spending in its budget area and finds the main one", () => {
    const items = [
      item({ category: "produce", actualPrice: 300, purchased: true }),
      item({ category: "cleaning", actualPrice: 120, purchased: true }),
      item({ category: "toiletries", estimatedPrice: 80, purchased: true }),
      item({ category: "appliances", actualPrice: 900, purchased: false }),
    ];
    expect(spendByArea(items)).toEqual({ groceries: 300, cleaning: 200, maintenance: 0 });
    expect(mainArea(items)).toBe("groceries");
  });

  it("knows when stock is low and when to buy again", () => {
    expect(stockState(0, 2)).toBe("out");
    expect(stockState(2, 2)).toBe("low");
    expect(stockState(3, 2)).toBe("ok");
    const base = { quantity: 5, minQuantity: 1, repeatUnit: "month" as const, repeatEvery: 1, lastPurchased: "2027-01-31" };
    expect(replenishDate(base, "2027-02-10")).toBe("2027-02-28");
    expect(replenishDate({ ...base, quantity: 1 }, "2027-02-10")).toBe("2027-02-10");
    expect(replenishDate({ ...base, repeatUnit: null }, "2027-02-10")).toBeNull();
  });
});
