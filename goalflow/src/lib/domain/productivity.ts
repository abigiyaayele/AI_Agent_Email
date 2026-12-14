import { DateTime } from "luxon";
import { addDays, eachDate, isoWeekday } from "./periods";

/**
 * Task progress maths over local dates. A task "belongs" to the day it is scheduled on (or due,
 * if unscheduled), matching My Day and Analytics. Completion is counted on the local day it
 * happened. Deferred tasks are left out of a day's plan.
 */
export type ProgressTask = {
  /** Local date the task is planned for (scheduled start, else due date). */
  anchor: string | null;
  /** Local date the task was completed. */
  completed: string | null;
  status: "todo" | "in_progress" | "done" | "blocked" | "deferred";
};

export type DayProgress = { date: string; planned: number; done: number; pending: number; pct: number | null; completed: number };

const pct = (done: number, planned: number) => (planned ? Math.round((done / planned) * 1000) / 10 : null);

/** Planned vs done for each date, plus every task completed that day (planned for it or not). */
export function dailyProgress(tasks: ProgressTask[], from: string, to: string): DayProgress[] {
  const planned = new Map<string, { planned: number; done: number }>();
  const completed = new Map<string, number>();
  for (const t of tasks) {
    if (t.anchor && t.status !== "deferred") {
      const p = planned.get(t.anchor) ?? { planned: 0, done: 0 };
      p.planned++;
      if (t.status === "done") p.done++;
      planned.set(t.anchor, p);
    }
    if (t.status === "done" && t.completed) completed.set(t.completed, (completed.get(t.completed) ?? 0) + 1);
  }
  return eachDate(from, to).map((date) => {
    const p = planned.get(date) ?? { planned: 0, done: 0 };
    return { date, planned: p.planned, done: p.done, pending: p.planned - p.done, pct: pct(p.done, p.planned), completed: completed.get(date) ?? 0 };
  });
}

export type PeriodProgress = { start: string; end: string; planned: number; done: number; pending: number; pct: number | null; completed: number };

/** Roll daily rows up into periods given as [start, end] date pairs. */
export function rollUp(days: DayProgress[], periods: { start: string; end: string }[]): PeriodProgress[] {
  return periods.map(({ start, end }) => {
    let planned = 0;
    let done = 0;
    let completed = 0;
    for (const d of days) {
      if (d.date < start || d.date > end) continue;
      planned += d.planned;
      done += d.done;
      completed += d.completed;
    }
    return { start, end, planned, done, pending: planned - done, pct: pct(done, planned), completed };
  });
}

/** The last `count` weeks (oldest first) ending with the week that contains `today`. */
export function lastWeeks(today: string, count: number, weekStartsOn = 1) {
  const ws = addDays(today, -((isoWeekday(today) - weekStartsOn + 7) % 7));
  return Array.from({ length: count }, (_, i) => {
    const start = addDays(ws, -7 * (count - 1 - i));
    return { start, end: addDays(start, 6) };
  });
}

/** The last `count` calendar months (oldest first) ending with the month that contains `today`. */
export function lastMonths(today: string, count: number) {
  const m = DateTime.fromISO(today, { zone: "UTC" }).startOf("month");
  return Array.from({ length: count }, (_, i) => {
    const s = m.minus({ months: count - 1 - i });
    return { start: s.toISODate()!, end: s.endOf("month").toISODate()! };
  });
}

/** Trailing average over `window` days of the completed count (shorter at the start). */
export function rollingAverage(values: number[], window = 7): number[] {
  return values.map((_, i) => {
    const slice = values.slice(Math.max(0, i - window + 1), i + 1);
    return Math.round((slice.reduce((a, b) => a + b, 0) / slice.length) * 10) / 10;
  });
}

export type Trend = {
  /** Completed per day in the recent window and in the window before it. */
  recentAvg: number;
  previousAvg: number;
  /** Relative change in percent, or null when there is nothing to compare with. */
  changePct: number | null;
  direction: "up" | "down" | "flat";
  /** Average completed tasks for each ISO weekday (1 = Monday) over the whole series. */
  byWeekday: { weekday: number; avg: number }[];
  bestWeekday: number | null;
  /** Consecutive days up to today with at least one task completed (today may still be open). */
  activeStreak: number;
};

/** Compare the last `window` days with the `window` days before them. `days` must be oldest first and end today. */
export function productivityTrend(days: DayProgress[], window: number): Trend {
  const recent = days.slice(-window);
  const previous = days.slice(-2 * window, -window);
  const avg = (rows: DayProgress[]) => (rows.length ? rows.reduce((a, d) => a + d.completed, 0) / rows.length : 0);
  const recentAvg = Math.round(avg(recent) * 10) / 10;
  const previousAvg = Math.round(avg(previous) * 10) / 10;
  const changePct = previous.length && avg(previous) > 0 ? Math.round(((avg(recent) - avg(previous)) / avg(previous)) * 100) : null;
  const direction = changePct === null ? (recentAvg > 0 && previous.length ? "up" : "flat") : changePct > 5 ? "up" : changePct < -5 ? "down" : "flat";

  const sums = new Map<number, { total: number; n: number }>();
  for (const d of days) {
    const w = isoWeekday(d.date);
    const s = sums.get(w) ?? { total: 0, n: 0 };
    s.total += d.completed;
    s.n++;
    sums.set(w, s);
  }
  const byWeekday = [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
    const s = sums.get(weekday);
    return { weekday, avg: s && s.n ? Math.round((s.total / s.n) * 10) / 10 : 0 };
  });
  const best = byWeekday.reduce((a, b) => (b.avg > a.avg ? b : a), byWeekday[0]!);

  let activeStreak = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    if (days[i]!.completed > 0) activeStreak++;
    else if (i === days.length - 1) continue;
    else break;
  }
  return { recentAvg, previousAvg, changePct, direction, byWeekday, bestWeekday: best.avg > 0 ? best.weekday : null, activeStreak };
}
