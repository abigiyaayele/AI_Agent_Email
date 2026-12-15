import { DateTime } from "luxon";
import type { HabitFrequency } from "@/lib/constants";
import { addDays, daysBetween, isoWeekday } from "./periods";

/**
 * Habit maths. Pure functions over local ISO dates (`yyyy-MM-dd`) so they are time-zone safe
 * once the caller has resolved "today" in the user's zone.
 *
 * - "daily" and "specific_days" habits are judged day by day: each scheduled day is done or missed.
 * - "weekly" habits are judged week by week: a week counts when it has `timesPerWeek` check-ins.
 * - The current day (or week) is still in progress, so it never breaks a streak or lowers
 *   consistency; it only counts once it is achieved.
 */
export type HabitRule = {
  frequency: HabitFrequency;
  daysOfWeek: number[];
  timesPerWeek: number;
  startDate: string;
};

export type DayState = "done" | "missed" | "pending" | "rest" | "future" | "before_start";

/** Is the habit due on this date (ignoring the start date)? Weekly habits can be done any day. */
export function isScheduledOn(h: HabitRule, date: string): boolean {
  if (h.frequency === "specific_days") return h.daysOfWeek.includes(isoWeekday(date));
  return true;
}

/** First day of the week containing `date` (weekStartsOn: 1 = Monday … 7 = Sunday). */
export function weekStart(date: string, weekStartsOn = 1): string {
  const diff = (isoWeekday(date) - weekStartsOn + 7) % 7;
  return addDays(date, -diff);
}

/** Check-ins a weekly habit needs in the week starting `ws`; the habit's first week is prorated. */
export function weeklyTarget(h: HabitRule, ws: string): number {
  const end = addDays(ws, 6);
  if (h.startDate > end) return 0;
  const first = h.startDate > ws ? h.startDate : ws;
  const available = daysBetween(first, end) + 1;
  return Math.min(h.timesPerWeek, available);
}

function countIn(done: Set<string>, from: string, to: string): number {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (done.has(d)) n++;
  return n;
}

/** Status of one calendar day, for calendars and the last-7-days strip. */
export function dayState(h: HabitRule, done: Set<string>, date: string, today: string): DayState {
  if (date < h.startDate) return done.has(date) ? "done" : "before_start";
  if (done.has(date)) return "done";
  if (date > today) return "future";
  if (!isScheduledOn(h, date)) return "rest";
  if (date === today) return "pending";
  // A weekly habit has no fixed days, so an empty day is not a miss.
  return h.frequency === "weekly" ? "rest" : "missed";
}

type Unit = { key: string; met: boolean; inProgress: boolean };

/** Every streak unit (scheduled day or week) from the start date up to today, oldest first. */
function units(h: HabitRule, done: Set<string>, today: string, weekStartsOn: number): Unit[] {
  const out: Unit[] = [];
  if (h.startDate > today) return out;
  if (h.frequency === "weekly") {
    const current = weekStart(today, weekStartsOn);
    for (let ws = weekStart(h.startDate, weekStartsOn); ws <= current; ws = addDays(ws, 7)) {
      const target = weeklyTarget(h, ws);
      out.push({ key: ws, met: target > 0 && countIn(done, ws, addDays(ws, 6)) >= target, inProgress: ws === current });
    }
    return out;
  }
  for (let d = h.startDate; d <= today; d = addDays(d, 1)) {
    if (!isScheduledOn(h, d)) continue;
    out.push({ key: d, met: done.has(d), inProgress: d === today });
  }
  return out;
}

export type StreakInfo = {
  current: number;
  longest: number;
  unit: "day" | "week";
  /** True when today's (or this week's) part is still open and the streak is waiting on it. */
  atRisk: boolean;
};

export function streaks(h: HabitRule, done: Set<string>, today: string, weekStartsOn = 1): StreakInfo {
  const list = units(h, done, today, weekStartsOn);
  let longest = 0;
  let run = 0;
  for (const u of list) {
    if (u.met) run++;
    else if (!u.inProgress) run = 0;
    longest = Math.max(longest, run);
  }
  let current = 0;
  let atRisk = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const u = list[i]!;
    if (u.met) current++;
    else if (u.inProgress) atRisk = true;
    else break;
  }
  if (current === 0) atRisk = false;
  return { current, longest, unit: h.frequency === "weekly" ? "week" : "day", atRisk };
}

export type Consistency = { done: number; expected: number; pct: number | null };

/**
 * Share of expected check-ins achieved between two dates (inclusive, clipped to the habit's start
 * and today). Weekly habits are scored by whole weeks that end inside the range, plus the current
 * week once its target is met.
 */
export function consistency(h: HabitRule, done: Set<string>, from: string, to: string, today: string, weekStartsOn = 1): Consistency {
  const start = from > h.startDate ? from : h.startDate;
  const end = to < today ? to : today;
  let got = 0;
  let expected = 0;
  if (start <= end) {
    if (h.frequency === "weekly") {
      const current = weekStart(today, weekStartsOn);
      for (let ws = weekStart(start, weekStartsOn); ws <= end; ws = addDays(ws, 7)) {
        const target = weeklyTarget(h, ws);
        if (!target) continue;
        const count = Math.min(target, countIn(done, ws, addDays(ws, 6)));
        if (ws === current && count < target) continue;
        // A week that started before the range only counts if it finishes inside it.
        if (ws < start && addDays(ws, 6) > end) continue;
        got += count;
        expected += target;
      }
    } else {
      for (let d = start; d <= end; d = addDays(d, 1)) {
        if (!isScheduledOn(h, d)) continue;
        if (d === today && !done.has(d)) continue;
        expected++;
        if (done.has(d)) got++;
      }
    }
  }
  return { done: got, expected, pct: expected ? Math.round((got / expected) * 1000) / 10 : null };
}

/** Is the habit still open for today (due and not yet checked in, or weekly target not reached)? */
export function dueToday(h: HabitRule, done: Set<string>, today: string, weekStartsOn = 1): boolean {
  if (h.startDate > today || done.has(today)) return false;
  if (h.frequency === "weekly") {
    const ws = weekStart(today, weekStartsOn);
    return countIn(done, ws, addDays(ws, 6)) < weeklyTarget(h, ws);
  }
  return isScheduledOn(h, today);
}

/** Check-ins so far in the week containing `today` and the week's target (weekly habits). */
export function weekProgress(h: HabitRule, done: Set<string>, today: string, weekStartsOn = 1) {
  const ws = weekStart(today, weekStartsOn);
  return { done: countIn(done, ws, addDays(ws, 6)), target: weeklyTarget(h, ws) };
}

/** Weeks of a month grid (each week is 7 dates, padded with neighbouring days). */
export function monthGrid(month: string, weekStartsOn = 1): string[][] {
  const first = `${month.slice(0, 7)}-01`;
  const last = DateTime.fromISO(first, { zone: "UTC" }).endOf("month").toISODate()!;
  const weeks: string[][] = [];
  for (let ws = weekStart(first, weekStartsOn); ws <= last; ws = addDays(ws, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(ws, i)));
  }
  return weeks;
}

/** Plain-language schedule, e.g. "Every day", "Mon, Wed, Fri", "3× per week". */
export function describeSchedule(h: Pick<HabitRule, "frequency" | "daysOfWeek" | "timesPerWeek">): string {
  if (h.frequency === "weekly") return `${h.timesPerWeek}× per week`;
  if (h.frequency === "daily" || h.daysOfWeek.length === 7) return "Every day";
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const days = [...h.daysOfWeek].sort((a, b) => a - b);
  if (days.join() === "1,2,3,4,5") return "Weekdays";
  if (days.join() === "6,7") return "Weekends";
  return days.map((d) => names[d - 1]).join(", ");
}
