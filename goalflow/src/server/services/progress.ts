import { and, eq, gte, lt, or, sql } from "drizzle-orm";
import { dailyProgress, lastMonths, lastWeeks, rollUp, type ProgressTask } from "@/lib/domain/productivity";
import { addDays, dayBounds, instantToLocal } from "@/lib/domain/periods";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";

/**
 * Task progress for the Progress page: today, the current week and month, the last 12 weeks and
 * 12 months, and daily completions for trend analysis. Computed only from the user's tasks.
 */
export async function progressOverview(userId: string, prefs: s.Preferences, today: string, trendDays: number, now = new Date()) {
  const tz = prefs.timezone;
  const weeks = lastWeeks(today, 12, prefs.weekStartsOn);
  const months = lastMonths(today, 12);
  const from = [weeks[0]!.start, months[0]!.start, addDays(today, -(2 * trendDays - 1))].sort()[0]!;
  const start = dayBounds(from, tz).start;
  const end = dayBounds(addDays(today, 31), tz).end;
  const anchor = sql`coalesce(${s.tasks.scheduledStart}, ${s.tasks.dueAt})`;

  const [rows, totals] = await Promise.all([
    db()
      .select({ id: s.tasks.id, title: s.tasks.title, status: s.tasks.status, priority: s.tasks.priority, scheduledStart: s.tasks.scheduledStart, dueAt: s.tasks.dueAt, completedAt: s.tasks.completedAt })
      .from(s.tasks)
      .where(and(eq(s.tasks.userId, userId), or(and(gte(anchor, start), lt(anchor, end)), and(gte(s.tasks.completedAt, start), lt(s.tasks.completedAt, end))))),
    db()
      .select({
        done: sql<number>`count(*) filter (where ${s.tasks.status} = 'done')`.mapWith(Number),
        open: sql<number>`count(*) filter (where ${s.tasks.status} in ('todo', 'in_progress', 'blocked'))`.mapWith(Number),
        overdue: sql<number>`count(*) filter (where ${s.tasks.status} in ('todo', 'in_progress', 'blocked') and ${s.tasks.dueAt} < ${now})`.mapWith(Number),
        firstDone: sql<Date | null>`min(${s.tasks.completedAt})`,
      })
      .from(s.tasks)
      .where(eq(s.tasks.userId, userId)),
  ]);

  const tasks: (ProgressTask & (typeof rows)[number])[] = rows.map((r) => {
    const a = r.scheduledStart ?? r.dueAt;
    return { ...r, anchor: a ? instantToLocal(a, tz).date : null, completed: r.completedAt ? instantToLocal(r.completedAt, tz).date : null };
  });
  const days = dailyProgress(tasks, from, addDays(today, 31));
  const todayRow = days.find((d) => d.date === today)!;
  const week = weeks.at(-1)!;
  const month = months.at(-1)!;
  const [weekTotals] = rollUp(days, [week]);
  const [monthTotals] = rollUp(days, [month]);
  const todayTasks = tasks
    .filter((t) => t.anchor === today && t.status !== "deferred")
    .sort((a, b) => Number(a.status === "done") - Number(b.status === "done") || (a.scheduledStart?.getTime() ?? 0) - (b.scheduledStart?.getTime() ?? 0));
  const firstDone = totals[0]?.firstDone ? new Date(totals[0].firstDone) : null;

  return {
    today: todayRow,
    todayTasks,
    week: { ...week, ...weekTotals!, days: days.filter((d) => d.date >= week.start && d.date <= week.end) },
    month: { ...month, ...monthTotals! },
    weeks: rollUp(days, weeks),
    months: rollUp(days, months),
    trend: days.filter((d) => d.date <= today).slice(-2 * trendDays),
    totals: { done: totals[0]?.done ?? 0, open: totals[0]?.open ?? 0, overdue: totals[0]?.overdue ?? 0, since: firstDone ? instantToLocal(firstDone, tz).date : null },
  };
}
