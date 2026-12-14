import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DayCell, EditHabitButton, HabitActions } from "@/components/habits/habit-client";
import { weeklyConsistency, YearHeatmap } from "@/components/habits/habit-bits";
import { ConsistencyChart } from "@/components/progress/charts";
import { Badge, Card, CardHeader, PageHeader, Stat, buttonClass } from "@/components/ui";
import { consistency, dayState, describeSchedule, monthGrid, streaks, weekProgress, weeklyTarget } from "@/lib/domain/habits";
import { addDays, formatDate, todayIn } from "@/lib/domain/periods";
import { WEEKDAYS } from "@/lib/format";
import { requireAuth } from "@/server/auth/session";
import { getHabit, toRule } from "@/server/services/habits";
import { goalOptions } from "@/server/services/task-view";

export const metadata = { title: "Habit" };

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
const shiftMonth = (m: string, by: number) => {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y!, mo! - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};

export default async function HabitPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ month?: string }> }) {
  const { user, prefs } = await requireAuth();
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [row, goals] = await Promise.all([getHabit(user.id, id), goalOptions(user.id)]);
  if (!row) notFound();
  const { habit, goalTitle, done } = row;
  const today = todayIn(prefs.timezone);
  const wso = prefs.weekStartsOn;
  const rule = toRule(habit);
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : today.slice(0, 7);
  const grid = monthGrid(month, wso);
  const streak = streaks(rule, done, today, wso);
  const c30 = consistency(rule, done, addDays(today, -29), today, today, wso);
  const cAll = consistency(rule, done, habit.startDate, today, today, wso);
  const week = weekProgress(rule, done, today, wso);
  const series = weeklyConsistency([{ rule, done }], today, 26, wso);
  const weekdayOrder = Array.from({ length: 7 }, (_, i) => WEEKDAYS[(wso - 1 + i) % 7]!);
  const inMonth = [...done].filter((d) => d.startsWith(month)).length;
  const unit = streak.unit;

  return (
    <div className="space-y-5">
      <PageHeader
        title={habit.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Link href={habit.archivedAt ? "/habits?archived=1" : "/habits"} className="hover:underline">
              ← Habits
            </Link>
            <span>· {describeSchedule(habit)}</span>
            <span>· since {formatDate(habit.startDate)}</span>
            {goalTitle ? (
              <Link href={`/goals/${habit.goalId}`} className="hover:underline">
                · supports {goalTitle}
              </Link>
            ) : null}
            {habit.archivedAt ? <Badge>archived</Badge> : null}
          </span>
        }
        actions={
          <>
            <EditHabitButton
              habitId={habit.id}
              goals={goals.map((g) => ({ id: g.id, title: g.title }))}
              defaults={{ title: habit.title, description: habit.description, frequency: habit.frequency, daysOfWeek: habit.daysOfWeek, timesPerWeek: habit.timesPerWeek, startDate: habit.startDate, goalId: habit.goalId }}
            />
            <HabitActions habitId={habit.id} title={habit.title} archived={Boolean(habit.archivedAt)} />
          </>
        }
      />
      {habit.description ? <p className="-mt-2 text-sm whitespace-pre-wrap text-muted">{habit.description}</p> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Current streak"
          value={plural(streak.current, unit)}
          hint={streak.atRisk ? (unit === "week" ? `${week.done}/${week.target} so far this week to keep it going` : "check in today to keep it going") : streak.current ? "keep it up" : "check in to start one"}
        />
        <Stat label="Longest streak" value={plural(streak.longest, unit)} />
        <Stat label="Consistency, 30 days" value={c30.pct === null ? "–" : `${Math.round(c30.pct)}%`} hint={`${c30.done} of ${c30.expected} expected`} />
        <Stat label="All-time consistency" value={cAll.pct === null ? "–" : `${Math.round(cAll.pct)}%`} hint={`${plural(done.size, "check-in")} in total`} />
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader
            title={formatDate(`${month}-01`, "LLLL yyyy")}
            subtitle={`${plural(inMonth, "check-in")} this month. Select a past day to add or remove a check-in.`}
            action={
              <div className="flex gap-1">
                <Link href={`/habits/${habit.id}?month=${shiftMonth(month, -1)}`} className={buttonClass("secondary", "sm")} aria-label="Previous month">
                  <ChevronLeft size={16} />
                </Link>
                {month !== today.slice(0, 7) ? (
                  <Link href={`/habits/${habit.id}`} className={buttonClass("secondary", "sm")}>
                    This month
                  </Link>
                ) : null}
                <Link href={`/habits/${habit.id}?month=${shiftMonth(month, 1)}`} className={buttonClass("secondary", "sm")} aria-label="Next month">
                  <ChevronRight size={16} />
                </Link>
              </div>
            }
          />
          <table className="w-full table-fixed border-separate border-spacing-1 text-center">
            <thead>
              <tr className="text-xs text-muted">
                {weekdayOrder.map((d) => (
                  <th key={d.value} className="font-medium">
                    <abbr title={d.long} className="no-underline">
                      {d.short}
                    </abbr>
                  </th>
                ))}
                {habit.frequency === "weekly" ? <th className="w-14 font-medium">Week</th> : null}
              </tr>
            </thead>
            <tbody>
              {grid.map((wk) => {
                const count = wk.filter((d) => done.has(d)).length;
                const target = weeklyTarget(rule, wk[0]!);
                return (
                  <tr key={wk[0]}>
                    {wk.map((d) =>
                      d.startsWith(month) ? (
                        <td key={d} className="p-0">
                          <div className="flex justify-center">
                            <DayCell habitId={habit.id} date={d} state={dayState(rule, done, d, today)} undone={dayState(rule, new Set(), d, today)} label={formatDate(d, "EEEE d LLLL")} today={today} />
                          </div>
                        </td>
                      ) : (
                        <td key={d} aria-hidden />
                      ),
                    )}
                    {habit.frequency === "weekly" ? (
                      <td className="text-xs tabular-nums">
                        {target && wk[0]! <= today ? <Badge tone={count >= target ? "ok" : "neutral"}>{`${count}/${target}`}</Badge> : null}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded bg-ok" /> done
            </span>
            {habit.frequency !== "weekly" ? (
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-danger-soft" /> missed
              </span>
            ) : null}
            <span className="flex items-center gap-1">
              <span className="inline-block h-3 w-3 rounded border-2 border-dashed border-ok" /> today
            </span>
            {habit.frequency === "specific_days" ? (
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-surface-2" /> rest day
              </span>
            ) : null}
          </p>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Weekly consistency" subtitle="Last 26 weeks." />
          <ConsistencyChart data={series} ariaLabel={`${habit.title} consistency per week`} />
        </Card>
      </div>

      <Card>
        <CardHeader title="Last 12 months" />
        <YearHeatmap rule={rule} done={done} today={today} weekStartsOn={wso} />
      </Card>
    </div>
  );
}
