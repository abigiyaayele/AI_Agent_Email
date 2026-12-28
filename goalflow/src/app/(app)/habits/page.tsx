import Link from "next/link";
import { Bell, CalendarCheck, CheckCheck, Flame, Percent } from "lucide-react";
import { DayCell, HabitLogControl, NewHabitButton } from "@/components/habits/habit-client";
import { HabitBadge, logInfo, weeklyConsistency } from "@/components/habits/habit-bits";
import { ConsistencyChart } from "@/components/progress/charts";
import { TrophyShelf } from "@/components/habits/badges";
import { habitBadges } from "@/lib/domain/badges";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Stat, cn } from "@/components/ui";
import { HABIT_ROUTINES, HABIT_ROUTINE_LABEL } from "@/lib/constants";
import { badDayState, describeSchedule, describeTarget } from "@/lib/domain/habits";
import { formatDate, todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { listHabits } from "@/server/services/habits";
import { goalOptions } from "@/server/services/task-view";

export const metadata = { title: "Habits" };

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

export default async function HabitsPage({ searchParams }: { searchParams: Promise<{ archived?: string }> }) {
  const { user, prefs } = await requireAuth();
  const sp = await searchParams;
  const showArchived = sp.archived === "1";
  const today = todayIn(prefs.timezone);
  const wso = prefs.weekStartsOn;
  const [habits, archived, goals] = await Promise.all([
    listHabits(user.id, today, wso, { archived: showArchived }),
    showArchived ? Promise.resolve([]) : listHabits(user.id, today, wso, { archived: true }),
    goalOptions(user.id),
  ]);

  // Habits to quit have nothing to do, so "done today" only counts habits you build.
  const building = habits.filter((h) => h.habit.kind === "build");
  const dueOrDone = building.filter((h) => h.dueToday || h.doneToday);
  const doneToday = building.filter((h) => h.doneToday).length;
  const c30 = habits.reduce((a, h) => ({ done: a.done + h.consistency30.done, expected: a.expected + h.consistency30.expected }), { done: 0, expected: 0 });
  const best = habits.reduce<(typeof habits)[number] | null>((b, h) => (!b || h.streak.current > b.streak.current ? h : b), null);
  const series = weeklyConsistency(habits, today, 12, wso);
  const goalOpts = goals.map((g) => ({ id: g.id, title: g.title }));
  // Habits grouped into morning, afternoon and evening routines, then the rest.
  const groups = HABIT_ROUTINES.map((routine) => {
    const items = habits.filter((h) => h.habit.routine === routine);
    const counted = items.filter((h) => h.habit.kind === "build" && (h.dueToday || h.doneToday));
    return { routine, items, due: counted.length, done: counted.filter((h) => h.doneToday).length };
  }).filter((g) => g.items.length);

  return (
    <div className="space-y-5">
      <PageHeader
        title={showArchived ? "Archived habits" : "Habits"}
        subtitle={showArchived ? <Link href="/habits" className="hover:underline">← Back to active habits</Link> : formatDate(today, "cccc, d LLLL")}
        actions={showArchived ? undefined : <NewHabitButton today={today} goals={goalOpts} />}
      />

      {!showArchived && habits.length ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat tone="green" icon={<CheckCheck size={18} />} label="Done today" value={`${doneToday} / ${dueOrDone.length}`} hint={dueOrDone.length - doneToday > 0 ? `${dueOrDone.length - doneToday} still to do` : "all done for today"} />
          <Stat
            tone="orange"
            icon={<Flame size={18} />}
            label="Best current streak"
            value={best && best.streak.current ? plural(best.streak.current, best.streak.unit) : "–"}
            hint={best && best.streak.current ? best.habit.title : "check in to start a streak"}
          />
          <Stat tone="sky" icon={<Percent size={18} />} label="Consistency, 30 days" value={c30.expected ? `${Math.round((c30.done / c30.expected) * 100)}%` : "–"} hint={`${c30.done} of ${c30.expected} expected check-ins`} />
          <Stat tone="violet" icon={<CalendarCheck size={18} />} label="Total check-ins" value={habits.reduce((n, h) => n + h.total, 0)} hint={`across ${plural(habits.length, "habit")}`} />
        </div>
      ) : null}

      {habits.length ? (
        <Card>
          <CardHeader title={showArchived ? "Archived" : "Your habits"} subtitle={
              showArchived
                ? "History is kept. Restore a habit from its page."
                : "Tap the circle to log today, or a day in the strip to fix an earlier day. For habits to quit, the shield logs a slip."
            } />
          <div className="space-y-5">
            {groups.map(({ routine, items, done: groupDone, due }) => (
              <div key={routine}>
                {groups.length > 1 || routine !== "anytime" ? (
                  <div className={cn("mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2", `pop-${HABIT_ROUTINE_LABEL[routine].tone}`, "goal-tint")}>
                    <span className="text-lg" aria-hidden>
                      {HABIT_ROUTINE_LABEL[routine].emoji}
                    </span>
                    <h3 className="font-semibold">{HABIT_ROUTINE_LABEL[routine].label}</h3>
                    {due ? (
                      <>
                        <span className="text-sm text-muted tabular-nums">
                          {groupDone} of {due} done
                        </span>
                        <span className="h-1.5 w-24 overflow-hidden rounded-full bg-surface/80" aria-hidden>
                          <span className="goal-fill block h-full rounded-full" style={{ width: `${(groupDone / due) * 100}%` }} />
                        </span>
                        {groupDone >= due ? <Badge tone="ok">Routine complete 🎉</Badge> : null}
                      </>
                    ) : null}
                  </div>
                ) : null}
                <ul className="divide-y divide-border">
                  {items.map((h) => (
              <li key={h.habit.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                {showArchived ? null : <HabitLogControl info={logInfo(h.habit)} date={today} done={h.doneToday} value={h.todayValue} />}
                <HabitBadge emoji={h.habit.emoji} color={h.habit.color} />
                <div className="min-w-0 flex-1 basis-48">
                  <Link href={`/habits/${h.habit.id}`} className="font-medium hover:underline">
                    {h.habit.title}
                  </Link>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    {h.habit.kind === "quit" ? <Badge tone="warn">quit</Badge> : null}
                    <span>{describeSchedule(h.habit)}</span>
                    {describeTarget(h.habit) && describeTarget(h.habit) !== "Avoid" ? <span>· {describeTarget(h.habit)}</span> : null}
                    {h.habit.reminderTime ? (
                      <span className="inline-flex items-center gap-0.5" title="Daily reminder">
                        <Bell size={11} aria-hidden />
                        <span className="sr-only">Reminder at</span> {h.habit.reminderTime}
                      </span>
                    ) : null}
                    {h.habit.frequency === "weekly" ? (
                      <Badge tone={h.week.done >= h.week.target ? "ok" : "neutral"}>
                        {h.week.done}/{h.week.target} this week
                      </Badge>
                    ) : null}
                    {h.habit.kind === "build" && !h.dueToday && !h.doneToday && h.habit.startDate <= today ? <Badge>rest day</Badge> : null}
                    {h.slippedToday ? <Badge tone="danger">{h.habit.measure === "check" ? "slip today" : "over the limit today"}</Badge> : null}
                    {h.habit.startDate > today ? <Badge tone="info">starts {formatDate(h.habit.startDate, "d LLL")}</Badge> : null}
                    {h.goalTitle ? (
                      <Link href={`/goals/${h.habit.goalId}`} className="truncate hover:underline">
                        → {h.goalTitle}
                      </Link>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-1" aria-label="Last 7 days">
                  {h.last7.map((d) => (
                    <div key={d.date} className="flex flex-col items-center gap-0.5">
                      <span className="text-[10px] text-muted" aria-hidden>
                        {formatDate(d.date, "ccccc")}
                      </span>
                      <DayCell
                        compact
                        habitId={h.habit.id}
                        date={d.date}
                        state={d.state}
                        undone={badDayState(h.rule, d.date, today)}
                        label={formatDate(d.date, "EEEE d LLL")}
                        today={today}
                        info={logInfo(h.habit)}
                        value={d.value}
                      />
                    </div>
                  ))}
                </div>
                <div className="flex w-full items-center gap-4 text-sm sm:w-auto">
                  <span className={h.streak.current ? "flex items-center gap-1 font-medium text-warn" : "flex items-center gap-1 text-muted"} title={`Longest: ${plural(h.streak.longest, h.streak.unit)}`}>
                    <Flame size={16} aria-hidden />
                    <span className="tabular-nums">{h.streak.current}</span>
                    <span className="sr-only">{h.habit.kind === "quit" ? `${h.streak.unit}s clean` : `${h.streak.unit} streak`}</span>
                    <span className="text-xs font-normal text-muted" aria-hidden>
                      {h.streak.unit === "week" ? "wk" : "d"}
                    </span>
                  </span>
                  <span className="w-20 text-right text-muted tabular-nums" title="Consistency over the last 30 days">
                    {h.consistency30.pct === null ? "–" : `${Math.round(h.consistency30.pct)}%`} <span className="text-xs">30d</span>
                  </span>
                </div>
              </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>
      ) : (
        <EmptyState
          title={showArchived ? "No archived habits" : "No habits yet"}
          action={showArchived ? undefined : <NewHabitButton today={today} goals={goalOpts} label="Create your first habit" />}
        >
          {showArchived
            ? null
            : "Habits are small things you repeat (every day, on chosen days, or a few times a week) or things you want to stop. Track them as done or not, as an amount like glasses of water, or as time spent."}
        </EmptyState>
      )}

      {!showArchived && habits.length ? (
        <Card>
          <CardHeader title="🏆 Trophy shelf" subtitle="Badges come from streaks and from the total of days you showed up. Once earned, they stay." />
          <TrophyShelf habits={habits.map((h) => ({ id: h.habit.id, title: h.habit.title, emoji: h.habit.emoji, progress: habitBadges(h.streak, h.total) }))} />
        </Card>
      ) : null}

      {!showArchived && habits.length ? (
        <Card>
          <CardHeader title="Consistency over time" subtitle="Share of expected check-ins you made each week, across all active habits." />
          <ConsistencyChart data={series} />
        </Card>
      ) : null}

      {!showArchived && archived.length ? (
        <p className="text-sm">
          <Link href="/habits?archived=1" className="text-muted hover:underline">
            Archived habits ({archived.length}) →
          </Link>
        </p>
      ) : null}
    </div>
  );
}
