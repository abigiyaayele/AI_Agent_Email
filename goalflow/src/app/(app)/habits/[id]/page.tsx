import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, ChevronRight, Flame, Trophy } from "lucide-react";
import { DayCell, EditHabitButton, HabitActions, HabitLogControl } from "@/components/habits/habit-client";
import { formValues, logInfo, weeklyConsistency, YearHeatmap, HabitBadge } from "@/components/habits/habit-bits";
import { ConsistencyChart } from "@/components/progress/charts";
import { BadgeShelf } from "@/components/habits/badges";
import { habitBadges } from "@/lib/domain/badges";
import { Badge, Card, CardHeader, PageHeader, Stat, buttonClass } from "@/components/ui";
import { badDayState, consistency, dayState, describeSchedule, describeTarget, formatHabitValue, formatProgress, monthGrid, streaks, weekProgress, weeklyTarget } from "@/lib/domain/habits";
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
  const today = todayIn(prefs.timezone);
  const [row, goals] = await Promise.all([getHabit(user.id, id, today), goalOptions(user.id)]);
  if (!row) notFound();
  const { habit, goalTitle, done, entries } = row;
  const quit = habit.kind === "quit";
  const measured = habit.measure !== "check";
  const info = logInfo(habit);
  const target = describeTarget(habit);
  const last30 = [...entries].filter(([d]) => d > addDays(today, -30) && d <= today);
  const sum30 = last30.reduce((n, [, v]) => n + (v ?? 0), 0);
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
  const badges = habitBadges(streak, done.size);

  return (
    <div className={`space-y-5 pop-${habit.color}`}>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <HabitBadge size="lg" emoji={habit.emoji} color={habit.color} />
            {habit.title}
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Link href={habit.archivedAt ? "/habits?archived=1" : "/habits"} className="hover:underline">
              ← Habits
            </Link>
            {quit ? <Badge tone="warn">quit</Badge> : null}
            <span>· {describeSchedule(habit)}</span>
            {target ? <span>· {target}</span> : null}
            {habit.reminderTime ? <span>· reminder at {habit.reminderTime}</span> : null}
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
            <EditHabitButton habitId={habit.id} goals={goals.map((g) => ({ id: g.id, title: g.title }))} defaults={formValues(habit)} />
            <HabitActions habitId={habit.id} title={habit.title} archived={Boolean(habit.archivedAt)} />
          </>
        }
      />
      {habit.description ? <p className="-mt-2 text-sm whitespace-pre-wrap text-muted">{habit.description}</p> : null}

      {!habit.archivedAt && habit.startDate <= today ? (
        <Card className="flex flex-wrap items-center gap-4">
          <HabitLogControl info={info} date={today} done={done.has(today)} value={entries.get(today) ?? (measured ? 0 : null)} />
          <p className="text-sm text-muted">
            {quit
              ? done.has(today)
                ? "Clean so far today."
                : measured
                  ? "Over the limit today. Tomorrow is a fresh start."
                  : "Slip logged today. Tomorrow is a fresh start."
              : measured
                ? `Today: ${formatProgress(habit, entries.get(today) ?? 0)}.`
                : done.has(today)
                  ? "Done today."
                  : "Not done yet today."}
          </p>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          tone="orange"
          icon={<Flame size={18} />}
          label="Current streak"
          value={plural(streak.current, unit)}
          hint={
            quit
              ? streak.current
                ? `${plural(streak.current, "day")} clean`
                : "starts again today"
              : streak.atRisk
                ? unit === "week"
                  ? `${week.done}/${week.target} so far this week to keep it going`
                  : "check in today to keep it going"
                : streak.current
                  ? "keep it up"
                  : "check in to start one"
          }
        />
        <Stat tone="violet" icon={<Trophy size={18} />} label="Longest streak" value={plural(streak.longest, unit)} />
        <Stat label="Consistency, 30 days" value={c30.pct === null ? "–" : `${Math.round(c30.pct)}%`} hint={`${c30.done} of ${c30.expected} expected`} />
        {measured ? (
          <Stat
            label="Last 30 days"
            value={formatHabitValue(habit, sum30)}
            hint={`about ${formatHabitValue(habit, Math.round((sum30 / 30) * 10) / 10)} a day · ${Math.round(cAll.pct ?? 0)}% of days ${quit ? "within the limit" : "on target"} all-time`}
          />
        ) : (
          <Stat label="All-time consistency" value={cAll.pct === null ? "–" : `${Math.round(cAll.pct)}%`} hint={quit ? `${plural(done.size, "clean day")} in total` : `${plural(done.size, "check-in")} in total`} />
        )}
      </div>

      <Card>
        <CardHeader title="🏅 Badges" subtitle={`${badges.earned.length} of ${badges.earned.length + badges.locked.length} earned`} />
        <BadgeShelf progress={badges} />
      </Card>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader
            title={formatDate(`${month}-01`, "LLLL yyyy")}
            subtitle={
              quit
                ? `${plural(inMonth, "clean day")} this month. ${measured ? "Select a past day to log its total." : "Select a past day to log or clear a slip."}`
                : `${plural(inMonth, measured ? "day" : "check-in")} ${measured ? "on target " : ""}this month. ${measured ? "Select a past day to log its total." : "Select a past day to add or remove a check-in."}`
            }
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
                            <DayCell
                              habitId={habit.id}
                              date={d}
                              state={dayState(rule, done, d, today)}
                              undone={badDayState(rule, d, today)}
                              label={formatDate(d, "EEEE d LLLL")}
                              today={today}
                              info={info}
                              value={entries.get(d) ?? null}
                            />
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
              <span className="inline-block h-3 w-3 rounded goal-fill" /> {quit ? "clean" : measured ? "on target" : "done"}
            </span>
            {habit.frequency !== "weekly" ? (
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-danger-soft" /> {quit ? (measured ? "over the limit" : "slip") : "missed"}
              </span>
            ) : null}
            {measured && !quit ? (
              <span className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded ring-1 ring-inset ring-ok/60" /> some logged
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
        <YearHeatmap rule={rule} done={done} today={today} weekStartsOn={wso} quit={quit} />
      </Card>
    </div>
  );
}
