import { describe, expect, it } from "vitest";
import {
  badDayState,
  consistency,
  dayState,
  describeSchedule,
  describeTarget,
  dueToday,
  entryMet,
  formatHabitValue,
  goodDays,
  monthGrid,
  streaks,
  weeklyTarget,
  weekProgress,
  type HabitRule,
} from "@/lib/domain/habits";
import { nextHabitFire, type HabitReminderInfo } from "@/lib/domain/reminders";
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

describe("amounts, durations and habits to quit", () => {
  const water = { kind: "build" as const, measure: "amount" as const, target: 8 };
  const quit = { kind: "quit" as const, measure: "check" as const, target: null };
  const coffee = { kind: "quit" as const, measure: "amount" as const, target: 2 };

  it("judges a day by its log", () => {
    expect(entryMet(water, undefined)).toBe(false);
    expect(entryMet(water, 5)).toBe(false);
    expect(entryMet(water, 8)).toBe(true);
    expect(entryMet(quit, undefined)).toBe(true);
    expect(entryMet(quit, null)).toBe(false);
    expect(entryMet(coffee, undefined)).toBe(true);
    expect(entryMet(coffee, 2)).toBe(true);
    expect(entryMet(coffee, 3)).toBe(false);
    expect(entryMet({ kind: "build", measure: "check", target: null }, null)).toBe(true);
  });

  it("counts days clean for a habit to quit, today included until a slip", () => {
    const h = { ...daily({ startDate: "2026-12-10" }), ...quit };
    const slips = new Map<string, number | null>([["2026-12-12", null]]);
    const good = goodDays(h, slips, TODAY);
    expect([...good]).toEqual(["2026-12-10", "2026-12-11", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"]);
    expect(streaks(h, good, TODAY)).toMatchObject({ current: 4, longest: 4, atRisk: false });
    const slippedToday = goodDays(h, new Map([...slips, [TODAY, null]]), TODAY);
    expect(streaks(h, slippedToday, TODAY).current).toBe(0);
    expect(badDayState(h, TODAY, TODAY)).toBe("missed");
    // Rest days of a quit habit on chosen days are neither clean nor slips.
    const weekdays = { ...h, frequency: "specific_days" as const, daysOfWeek: [1, 2, 3, 4, 5] };
    expect(goodDays(weekdays, new Map(), TODAY).has("2026-12-13")).toBe(false);
    expect(badDayState(weekdays, "2026-12-13", TODAY)).toBe("rest");
  });

  it("counts a measured day only when it reaches the target", () => {
    const h = { ...daily({ startDate: "2026-12-10" }), ...water };
    const logs = new Map<string, number | null>([["2026-12-14", 8], ["2026-12-15", 9], [TODAY, 3]]);
    const good = goodDays(h, logs, TODAY);
    expect([...good]).toEqual(["2026-12-14", "2026-12-15"]);
    expect(streaks(h, good, TODAY)).toMatchObject({ current: 2, atRisk: true });
  });

  it("describes targets and amounts in plain words", () => {
    expect(describeTarget({ ...water, unit: "glasses" })).toBe("8 glasses a day");
    expect(describeTarget({ kind: "build", measure: "duration", target: 90, unit: "" })).toBe("1 h 30 min a day");
    expect(describeTarget({ ...coffee, unit: "coffees" })).toBe("At most 2 coffees a day");
    expect(describeTarget({ ...coffee, target: 0, unit: "coffees" })).toBe("Avoid");
    expect(describeTarget({ ...quit, unit: "" })).toBe("Avoid");
    expect(describeTarget({ kind: "build", measure: "check", target: null, unit: "" })).toBeNull();
    expect(formatHabitValue({ measure: "duration", unit: "" }, 45)).toBe("45 min");
    expect(formatHabitValue({ measure: "duration", unit: "" }, 120)).toBe("2 h");
    expect(formatHabitValue({ measure: "amount", unit: "km" }, 2.555)).toBe("2.56 km");
  });

  it("validates targets, units and quit frequencies", () => {
    const base = { title: "Water", startDate: TODAY };
    expect(HabitSchema.safeParse({ ...base, measure: "amount", target: "8" }).success).toBe(false); // no unit
    expect(HabitSchema.safeParse({ ...base, measure: "amount", target: "", unit: "glasses" }).success).toBe(false);
    expect(HabitSchema.safeParse({ ...base, measure: "duration", target: "0" }).success).toBe(false);
    expect(HabitSchema.parse({ ...base, kind: "quit", measure: "amount", target: "0", unit: "coffees" })).toMatchObject({ target: 0, unit: "coffees" });
    expect(HabitSchema.safeParse({ ...base, kind: "quit", frequency: "weekly" }).success).toBe(false);
    expect(HabitSchema.parse({ ...base, measure: "check", target: "5", unit: "x", reminderTime: "" })).toMatchObject({ target: null, unit: "", reminderTime: null });
    expect(HabitSchema.parse({ ...base, reminderTime: "07:30" }).reminderTime).toBe("07:30");
    expect(HabitSchema.safeParse({ ...base, reminderTime: "25:00" }).success).toBe(false);
  });
});

describe("habit reminders", () => {
  const h: HabitReminderInfo = { frequency: "daily", daysOfWeek: [1, 2, 3, 4, 5, 6, 7], startDate: "2026-12-01", reminderTime: "07:30", archived: false };

  it("fires at the local time on scheduled days only", () => {
    expect(nextHabitFire(h, "Europe/Berlin", new Date("2026-12-16T05:00:00Z"))).toEqual(new Date("2026-12-16T06:30:00Z"));
    expect(nextHabitFire(h, "Europe/Berlin", new Date("2026-12-16T06:30:00Z"))).toEqual(new Date("2026-12-17T06:30:00Z"));
    // Weekdays only: from Friday evening, the next one is Monday.
    const weekdays = { ...h, frequency: "specific_days" as const, daysOfWeek: [1, 2, 3, 4, 5] };
    expect(nextHabitFire(weekdays, "UTC", new Date("2026-12-18T20:00:00Z"))).toEqual(new Date("2026-12-21T07:30:00Z"));
  });

  it("waits for the start date and stays quiet when archived or without a time", () => {
    expect(nextHabitFire({ ...h, startDate: "2027-02-01" }, "UTC", new Date("2026-12-16T00:00:00Z"))).toEqual(new Date("2027-02-01T07:30:00Z"));
    expect(nextHabitFire({ ...h, archived: true }, "UTC", new Date("2026-12-16T00:00:00Z"))).toBeNull();
    expect(nextHabitFire({ ...h, reminderTime: null }, "UTC", new Date("2026-12-16T00:00:00Z"))).toBeNull();
  });
});
