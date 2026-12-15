import { describe, expect, it } from "vitest";
import { consistency, dayState, describeSchedule, dueToday, monthGrid, streaks, weeklyTarget, weekProgress, type HabitRule } from "@/lib/domain/habits";
import { addDays } from "@/lib/domain/periods";
import { HabitSchema } from "@/lib/validation/habit";

// 2026-12-16 is a Wednesday; weeks start on Monday 2026-12-14.
const TODAY = "2026-12-16";
const daily = (over: Partial<HabitRule> = {}): HabitRule => ({ frequency: "daily", daysOfWeek: [1, 2, 3, 4, 5, 6, 7], timesPerWeek: 3, startDate: "2026-11-01", ...over });
const range = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};

describe("habit streaks", () => {
  it("counts consecutive days and does not break on today before check-in", () => {
    const done = new Set(range("2026-12-10", "2026-12-15"));
    const s = streaks(daily(), done, TODAY);
    expect(s).toMatchObject({ current: 6, unit: "day", atRisk: true });
    expect(streaks(daily(), new Set([...done, TODAY]), TODAY)).toMatchObject({ current: 7, atRisk: false });
  });

  it("resets after a missed day and remembers the longest run", () => {
    const done = new Set([...range("2026-11-01", "2026-11-10"), ...range("2026-12-14", "2026-12-16")]);
    expect(streaks(daily(), done, TODAY)).toMatchObject({ current: 3, longest: 10 });
  });

  it("skips rest days for habits on specific days", () => {
    // Weekdays only; the weekend of 12–13 Dec is not scheduled, so Fri 11 → Mon 14 is unbroken.
    const h = daily({ frequency: "specific_days", daysOfWeek: [1, 2, 3, 4, 5] });
    const done = new Set(["2026-12-10", "2026-12-11", "2026-12-14", "2026-12-15", "2026-12-16"]);
    expect(streaks(h, done, TODAY).current).toBe(5);
    expect(dayState(h, done, "2026-12-13", TODAY)).toBe("rest");
    expect(dayState(h, new Set(), "2026-12-09", TODAY)).toBe("missed");
  });

  it("counts weekly habits in weeks that reach their target", () => {
    const h = daily({ frequency: "weekly", timesPerWeek: 2, startDate: "2026-11-23" });
    // Weeks of 23 Nov, 30 Nov and 7 Dec each have 2 check-ins; this week has 1 so far.
    const done = new Set(["2026-11-24", "2026-11-27", "2026-12-01", "2026-12-02", "2026-12-08", "2026-12-12", "2026-12-14"]);
    expect(streaks(h, done, TODAY)).toMatchObject({ current: 3, longest: 3, unit: "week", atRisk: true });
    expect(weekProgress(h, done, TODAY)).toEqual({ done: 1, target: 2 });
    expect(dueToday(h, done, TODAY)).toBe(true);
    expect(dueToday(h, new Set([...done, "2026-12-15"]), TODAY)).toBe(false);
    // A weekly habit has no fixed days, so an empty past day is not a miss.
    expect(dayState(h, done, "2026-12-09", TODAY)).toBe("rest");
  });

  it("prorates the first week of a weekly habit", () => {
    const h = daily({ frequency: "weekly", timesPerWeek: 5, startDate: "2026-12-19" });
    expect(weeklyTarget(h, "2026-12-14")).toBe(2);
    expect(weeklyTarget(h, "2026-12-21")).toBe(5);
    expect(weeklyTarget(h, "2026-12-07")).toBe(0);
  });

  it("returns nothing for a habit that has not started", () => {
    expect(streaks(daily({ startDate: "2027-01-01" }), new Set(), TODAY)).toMatchObject({ current: 0, longest: 0 });
    expect(dueToday(daily({ startDate: "2027-01-01" }), new Set(), TODAY)).toBe(false);
  });
});

describe("habit consistency", () => {
  it("is the share of scheduled days done, ignoring an open today", () => {
    const done = new Set(range("2026-12-07", "2026-12-13").filter((_, i) => i % 2 === 0)); // 4 of 7
    expect(consistency(daily(), done, "2026-12-07", TODAY, TODAY)).toEqual({ done: 4, expected: 9, pct: 44.4 });
    expect(consistency(daily(), new Set([...done, TODAY]), "2026-12-07", TODAY, TODAY).expected).toBe(10);
  });

  it("never looks before the start date", () => {
    expect(consistency(daily({ startDate: "2026-12-15" }), new Set(["2026-12-15"]), "2026-11-01", TODAY, TODAY)).toEqual({ done: 1, expected: 1, pct: 100 });
    expect(consistency(daily({ startDate: "2027-01-01" }), new Set(), "2026-11-01", TODAY, TODAY).pct).toBeNull();
  });

  it("scores weekly habits by week, capped at the target", () => {
    const h = daily({ frequency: "weekly", timesPerWeek: 2, startDate: "2026-11-30" });
    const done = new Set(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-09"]);
    // 2/2 (extra check-in not counted) + 1/2; the current week is open and has none yet.
    expect(consistency(h, done, "2026-11-30", TODAY, TODAY)).toEqual({ done: 3, expected: 4, pct: 75 });
  });
});

describe("habit helpers", () => {
  it("builds a month grid from the week start", () => {
    const g = monthGrid("2026-12", 1);
    expect(g[0]![0]).toBe("2026-11-30");
    expect(g.at(-1)!.at(-1)).toBe("2027-01-03");
    expect(g.every((w) => w.length === 7)).toBe(true);
    expect(monthGrid("2026-12", 7)[0]![0]).toBe("2026-11-29");
  });

  it("describes schedules in plain words", () => {
    expect(describeSchedule({ frequency: "daily", daysOfWeek: [], timesPerWeek: 1 })).toBe("Every day");
    expect(describeSchedule({ frequency: "specific_days", daysOfWeek: [5, 1, 3], timesPerWeek: 1 })).toBe("Mon, Wed, Fri");
    expect(describeSchedule({ frequency: "specific_days", daysOfWeek: [1, 2, 3, 4, 5], timesPerWeek: 1 })).toBe("Weekdays");
    expect(describeSchedule({ frequency: "weekly", daysOfWeek: [], timesPerWeek: 3 })).toBe("3× per week");
  });

  it("validates habit forms", () => {
    const ok = HabitSchema.parse({ title: " Read ", frequency: "specific_days", daysOfWeek: ["3", "1", "1", "9"], startDate: TODAY });
    expect(ok).toMatchObject({ title: "Read", daysOfWeek: [1, 3], goalId: null, timesPerWeek: 3 });
    expect(HabitSchema.parse({ title: "Run", frequency: "daily", daysOfWeek: ["2"], startDate: TODAY }).daysOfWeek).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(HabitSchema.safeParse({ title: "Run", frequency: "specific_days", startDate: TODAY }).success).toBe(false);
    expect(HabitSchema.safeParse({ title: "Run", frequency: "weekly", timesPerWeek: "8", startDate: TODAY }).success).toBe(false);
    expect(HabitSchema.safeParse({ title: "", startDate: TODAY }).success).toBe(false);
  });
});
