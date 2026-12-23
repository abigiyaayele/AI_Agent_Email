import { DateTime } from "luxon";

/** First and last day of the month that contains `iso` (YYYY-MM-DD or YYYY-MM). */
export function monthBounds(iso: string): { start: string; end: string } {
  const d = DateTime.fromISO(iso.length === 7 ? `${iso}-01` : iso, { zone: "UTC" }).startOf("month");
  return { start: d.toISODate()!, end: d.endOf("month").toISODate()! };
}

/** Every month (YYYY-MM) a goal spans, oldest first. Capped so a decades-long goal stays readable. */
export function monthsBetween(startDate: string, targetDate: string, max = 36): string[] {
  let d = DateTime.fromISO(startDate, { zone: "UTC" }).startOf("month");
  const end = DateTime.fromISO(targetDate, { zone: "UTC" }).startOf("month");
  const out: string[] = [];
  while (d <= end && out.length < max) {
    out.push(d.toFormat("yyyy-MM"));
    d = d.plus({ months: 1 });
  }
  return out;
}

export type TimelineState = "done" | "overdue" | "current" | "upcoming";

type MilestoneLike = { id: string; dueDate: string | null; completedAt: Date | null; sortOrder: number };

/**
 * Milestones in date order with their state. "current" is the first open one, so the timeline can
 * say what the group is working toward now.
 */
export function milestoneTimeline<M extends MilestoneLike>(items: M[], today: string): (M & { state: TimelineState })[] {
  const sorted = [...items].sort((a, b) => (a.dueDate ?? "9999-12-31").localeCompare(b.dueDate ?? "9999-12-31") || a.sortOrder - b.sortOrder);
  let currentSet = false;
  return sorted.map((m) => {
    let state: TimelineState;
    if (m.completedAt) state = "done";
    else if (m.dueDate && m.dueDate < today) state = "overdue";
    else if (!currentSet) {
      state = "current";
      currentSet = true;
    } else state = "upcoming";
    return { ...m, state };
  });
}

/** Group monthly objectives by month (YYYY-MM), newest month last. */
export function objectivesByMonth<O extends { periodStart: string | null }>(items: O[]): { month: string; items: O[] }[] {
  const map = new Map<string, O[]>();
  for (const o of items) {
    if (!o.periodStart) continue;
    const k = o.periodStart.slice(0, 7);
    map.set(k, [...(map.get(k) ?? []), o]);
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, list]) => ({ month, items: list }));
}

export type Forecast = {
  /** Percentage points gained per week over the recent window. */
  perWeek: number;
  /** Points per week still needed to finish on the target date. */
  neededPerWeek: number;
  /** When the goal reaches 100% at the recent rate, or null if it isn't moving. */
  projectedDate: string | null;
  verdict: "done" | "on_track" | "behind" | "stalled" | "too_early";
};

/**
 * Where the goal is heading, from its progress history. Uses the last `windowDays` of snapshots
 * (falling back to the whole history), so a slow start doesn't drag the projection forever.
 */
export function forecast(
  points: { at: Date; pct: number }[],
  targetDate: string,
  today: string,
  windowDays = 28,
): Forecast {
  const sorted = [...points].sort((a, b) => a.at.getTime() - b.at.getTime());
  const latest = sorted.at(-1);
  const pct = latest?.pct ?? 0;
  const todayDt = DateTime.fromISO(today, { zone: "UTC" });
  const weeksLeft = Math.max(DateTime.fromISO(targetDate, { zone: "UTC" }).diff(todayDt, "days").days / 7, 0);
  const neededPerWeek = pct >= 100 ? 0 : weeksLeft > 0 ? round1((100 - pct) / weeksLeft) : 100 - pct;
  if (pct >= 100) return { perWeek: 0, neededPerWeek: 0, projectedDate: today, verdict: "done" };
  if (sorted.length < 2) return { perWeek: 0, neededPerWeek, projectedDate: null, verdict: "too_early" };
  const cutoff = latest!.at.getTime() - windowDays * 86_400_000;
  const base = sorted.find((p) => p.at.getTime() >= cutoff && p !== latest) ?? sorted[0]!;
  const days = (latest!.at.getTime() - base.at.getTime()) / 86_400_000;
  if (days < 1) return { perWeek: 0, neededPerWeek, projectedDate: null, verdict: "too_early" };
  const perWeek = round1(((pct - base.pct) / days) * 7);
  if (perWeek <= 0) return { perWeek: Math.max(perWeek, 0), neededPerWeek, projectedDate: null, verdict: "stalled" };
  const weeksToGo = (100 - pct) / perWeek;
  const projected = todayDt.plus({ days: Math.ceil(weeksToGo * 7) }).toISODate()!;
  return { perWeek, neededPerWeek, projectedDate: projected, verdict: projected <= targetDate ? "on_track" : "behind" };
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}
