import Link from "next/link";
import { Suspense } from "react";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { AlertTriangle, BookHeart, CalendarClock, Flame, ListChecks, PartyPopper, Sparkles, Sun, Target, Timer } from "lucide-react";
import { greetingFor, nudgeFor } from "@/lib/cheer";
import { HABIT_ROUTINES } from "@/lib/constants";
import { getYearVision } from "@/server/services/vision";
import { HabitLogControl } from "@/components/habits/habit-client";
import { HabitBadge, logInfo } from "@/components/habits/habit-bits";
import { Badge, Card, CardHeader, EmptyState, LinkButton, ProgressBar, Stat, cn } from "@/components/ui";
import { PaceBadge } from "@/components/goals/goal-bits";
import { DayTimeline, type TimelineItem } from "@/components/planner/timeline";
import { QuickAdd, TaskListView } from "@/components/tasks/task-list";
import { addDays, dayBounds, eachDate, formatDate, formatInstant, nowIn, periodContaining, todayIn } from "@/lib/domain/periods";
import { commitmentsOn, dailyCapacityMinutes, overlappingPairs, plannedMinutes } from "@/lib/domain/scheduling";
import { formatMinutes } from "@/lib/domain/timer";
import { requireAuth } from "@/server/auth/session";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { listSchedules } from "@/server/services/account";
import { listHabits } from "@/server/services/habits";
import { loadGoalForest } from "@/server/services/goals";
import { loadTogetherSummary, TogetherSummary } from "@/components/together/summary";
import { goalOptions, toTaskItem } from "@/server/services/task-view";
import { sortByPriority, tasksInRange, toLoadTask, withRepeatsFilledIn } from "@/server/services/tasks";
import { buildTimesheet } from "@/server/services/timesheet";

export const metadata = { title: "Dashboard" };

const OPEN = ["todo", "in_progress", "blocked"] as const;

export default async function DashboardPage() {
  const { user, prefs } = await requireAuth();
  const tz = prefs.timezone;
  const now = new Date();
  const local = nowIn(tz, now);
  const today = todayIn(tz, now);
  const { start, end } = dayBounds(today, tz);
  const week = periodContaining("week", today, tz, prefs.weekStartsOn);
  // Everything that doesn't read tasks starts now; the task reads run while repeating tasks are filled in.
  const together = loadTogetherSummary(user.id, today);
  const independent = Promise.all([listSchedules(user.id), goalOptions(user.id), listHabits(user.id, today, prefs.weekStartsOn), getYearVision(user.id, Number(today.slice(0, 4)))]);
  // Both are awaited below; this only stops an early failure from being reported as unhandled.
  together.catch(() => {});
  independent.catch(() => {});
  const loadTasks = () =>
    Promise.all([
    tasksInRange(user.id, start, end),
    db()
      .select({ task: s.tasks, goalTitle: s.goals.title })
      .from(s.tasks)
      .leftJoin(s.goals, eq(s.goals.id, s.tasks.goalId))
      .where(and(eq(s.tasks.userId, user.id), inArray(s.tasks.status, [...OPEN]), lt(s.tasks.dueAt, start)))
      .orderBy(asc(s.tasks.dueAt))
      .limit(10),
    db()
      .select({ task: s.tasks, goalTitle: s.goals.title })
      .from(s.tasks)
      .leftJoin(s.goals, eq(s.goals.id, s.tasks.goalId))
      .where(and(eq(s.tasks.userId, user.id), inArray(s.tasks.status, [...OPEN]), gte(s.tasks.dueAt, end), lt(s.tasks.dueAt, dayBounds(addDays(today, 7), tz).end)))
      .orderBy(asc(s.tasks.dueAt))
      .limit(8),
    loadGoalForest(user.id, today),
    buildTimesheet(user.id, tz, eachDate(week.start, week.end), now),
    ]);
  const [[rows, overdue, upcoming, forest, sheet], [schedules, goals, habits, vision]] = await Promise.all([
    withRepeatsFilledIn(user.id, start, dayBounds(addDays(today, 7), tz).end, loadTasks),
    independent,
  ]);
  const routineOrder = (h: (typeof habits)[number]) => HABIT_ROUTINES.indexOf(h.habit.routine);
  // Morning habits first, then afternoon, evening and the rest, so the list follows the day.
  const todayHabits = habits.filter((h) => h.dueToday || (h.doneToday && h.habit.kind === "build")).sort((a, b) => routineOrder(a) - routineOrder(b));
  // Habits to quit are listed after the rest: there is nothing to do, only a slip to log.
  const quitHabits = habits.filter((h) => h.habit.kind === "quit" && h.habit.startDate <= today);

  const open = rows.filter((r) => r.task.status !== "done" && r.task.status !== "deferred");
  const done = rows.filter((r) => r.task.status === "done");
  const top3 = sortByPriority([...open, ...overdue].map((r) => ({ ...r, priority: r.task.priority, scheduledStart: r.task.scheduledStart, dueAt: r.task.dueAt }))).slice(0, 3);
  const planned = open.reduce((sum, r) => sum + plannedMinutes(toLoadTask(r.task)), 0);
  const capacity = dailyCapacityMinutes(today, prefs);
  const focusToday = sheet.days.find((d) => d.key === today)?.focus ?? 0;

  const timeline: TimelineItem[] = [
    ...rows
      .filter((r) => r.task.scheduledStart && r.task.scheduledEnd)
      .map((r) => ({ id: r.task.id, label: r.task.title, start: r.task.scheduledStart!, end: r.task.scheduledEnd!, kind: "task" as const, status: r.task.status, href: `/tasks/${r.task.id}` })),
    ...commitmentsOn(today, tz, schedules).map((c) => ({ ...c, kind: "commitment" as const })),
  ];
  const conflicts = new Set(overlappingPairs(timeline.filter((t) => t.status !== "done")).flatMap(([a, b]) => [a.id, b.id]));
  timeline.forEach((t) => (t.conflict = conflicts.has(t.id)));

  const active = forest.goals.filter((g) => g.status === "active" || g.status === "not_started");
  const current = (level: s.Goal["level"]) => active.filter((g) => g.level === level && g.startDate <= today && g.targetDate >= today);
  const horizonCards = [
    { level: "week" as const, title: "This week", href: "/plan/week" },
    { level: "month" as const, title: "This month", href: "/plan/month" },
    { level: "year" as const, title: "This year", href: "/plan/year" },
  ].map((h) => ({ ...h, goals: current(h.level) }));
  const goalDeadlines = active.filter((g) => g.targetDate >= today && g.targetDate <= addDays(today, 30) && g.progress.pct < 100).slice(0, 5);
  const behind = active.filter((g) => g.pace === "behind" || g.pace === "at_risk" || g.pace === "overdue").length;
  const [ph] = prefs.preferredStart.split(":").map(Number);
  const [eh] = prefs.preferredEnd.split(":").map(Number);
  const greeting = greetingFor(local.hour);

  return (
    <div className="space-y-5">
      <header className="hero-wash relative overflow-hidden rounded-2xl border border-border p-5 sm:p-6">
        <div className="relative flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-muted">{local.toFormat("cccc, d LLLL yyyy")}</p>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight sm:text-3xl">
              {greeting.word}, {user.name.split(" ")[0]} <span aria-hidden>{greeting.emoji}</span>
            </h1>
            <p className="mt-2 flex items-center gap-1.5 text-sm text-fg/80">
              <Sparkles size={14} className="text-[var(--pop-pink)]" aria-hidden /> {nudgeFor(today)}
            </p>
            <Link
              href="/plan/year"
              className={cn("mt-3 inline-flex items-center gap-1.5 rounded-full bg-surface/80 px-3 py-1 text-sm font-medium shadow-sm hover:bg-surface", `pop-${vision?.color ?? "violet"}`)}
            >
              <span className="goal-ink">{today.slice(0, 4)}</span>
              {vision?.word ? <span className="goal-ink font-bold">{vision.word}</span> : <span className="text-muted">Pick your word of the year →</span>}
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LinkButton size="sm" href="/today">
              <Sun size={14} aria-hidden /> Plan my day
            </LinkButton>
            <LinkButton size="sm" href={`/notes/journal?date=${today}`}>
              <BookHeart size={14} aria-hidden /> Journal
            </LinkButton>
            <LinkButton size="sm" variant="primary" href="/plan/day">
              Daily summary
            </LinkButton>
          </div>
        </div>
        {rows.length ? (
          <div className="relative mt-4">
            <div className="mb-1 flex justify-between text-xs font-medium text-fg/70">
              <span>Today&apos;s progress</span>
              <span className="tabular-nums">{Math.round((done.length / rows.length) * 100)}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-surface/70" role="progressbar" aria-label="Tasks done today" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((done.length / rows.length) * 100)}>
              <div className="h-full rounded-full bg-gradient-to-r from-[var(--pop-orange)] via-[var(--pop-pink)] to-[var(--pop-violet)]" style={{ width: `${(done.length / rows.length) * 100}%` }} />
            </div>
          </div>
        ) : null}
      </header>
      {!prefs.onboarded ? (
        <Card>
          <p className="font-medium">Finish setting up</p>
          <p className="mt-1 text-sm text-muted">Confirm your working hours so GoalFlow can calculate realistic plans.</p>
          <LinkButton className="mt-3" variant="primary" href="/settings">
            Open settings
          </LinkButton>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="teal" icon={<ListChecks size={18} />} label="Today" value={`${done.length} / ${rows.length} done`} hint={`${formatMinutes(planned)} planned of ${formatMinutes(capacity)} available`} />
        <Stat tone="violet" icon={<Timer size={18} />} label="Focus today" value={formatMinutes(focusToday)} hint={`${formatMinutes(sheet.focus)} this week`} />
        <Stat tone={overdue.length ? "coral" : "green"} icon={overdue.length ? <AlertTriangle size={18} /> : <PartyPopper size={18} />} label="Overdue" value={overdue.length} hint={overdue.length ? "needs a new date" : "nothing late"} />
        <Stat tone="sky" icon={<Target size={18} />} label="Goals behind pace" value={behind} hint={`${active.length} active goals`} />
      </div>

      <Card>
        <QuickAdd date={today} goals={goals} />
      </Card>

      <Suspense fallback={null}>
        <TogetherSummary data={together} />
      </Suspense>

      <div className="grid gap-5 lg:grid-cols-5">
        <div className="@container space-y-5 lg:col-span-3">
          <Card>
            <CardHeader title="Top three priorities" action={<Link href="/today" className="text-sm text-muted hover:underline">My Day →</Link>} />
            {top3.length ? <TaskListView items={top3.map((r) => toTaskItem(r, tz, now))} tomorrow={addDays(today, 1)} /> : <EmptyState title="Nothing planned for today">Use quick add above, or pull work from your backlog in My Day.</EmptyState>}
            {planned > capacity ? (
              <p className="mt-3 flex items-center gap-1.5 text-sm text-danger">
                <AlertTriangle size={14} /> Today is over capacity by {formatMinutes(planned - capacity)}. <Link href="/today" className="underline">Rebalance</Link>
              </p>
            ) : null}
          </Card>

          <div className="grid gap-5 @xl:grid-cols-3">
            {horizonCards.map((h) => (
              <Card key={h.level}>
                <CardHeader title={h.title} action={<Link href={h.href} className="text-xs text-muted hover:underline">Review</Link>} />
                {h.goals.length ? (
                  <ul className="space-y-3">
                    {h.goals.slice(0, 4).map((g) => (
                      <li key={g.id}>
                        <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                          <Link href={`/goals/${g.id}`} className="truncate hover:underline">
                            {g.title}
                          </Link>
                          <span className="shrink-0 tabular-nums">{Math.round(g.progress.pct)}%</span>
                        </div>
                        <ProgressBar value={g.progress.pct} expected={g.expected} label={`${g.title} progress`} />
                        <div className="mt-1">
                          <PaceBadge pace={g.pace} />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">
                    No {h.level}ly goal. <Link href="/goals/plan" className="underline">Break one down</Link>
                  </p>
                )}
              </Card>
            ))}
          </div>

          <div className="grid gap-5 @lg:grid-cols-2">
            <Card className={overdue.length ? "border-danger/40" : undefined}>
              <CardHeader title="Overdue" />
              <TaskListView items={overdue.map((r) => toTaskItem(r, tz, now))} tomorrow={today} empty={<p className="text-sm text-muted">Nothing overdue.</p>} />
            </Card>
            <Card>
              <CardHeader title="Upcoming deadlines" subtitle="Next 7 days" />
              {upcoming.length || goalDeadlines.length ? (
                <ul className="space-y-2 text-sm">
                  {upcoming.map((r) => (
                    <li key={r.task.id} className="flex items-center gap-2">
                      <CalendarClock size={14} className="shrink-0 text-muted" />
                      <Link href={`/tasks/${r.task.id}`} className="flex-1 truncate hover:underline">
                        {r.task.title}
                      </Link>
                      <span className="text-xs text-muted">{formatInstant(r.task.dueAt, tz, "EEE d LLL")}</span>
                    </li>
                  ))}
                  {goalDeadlines.map((g) => (
                    <li key={g.id} className="flex items-center gap-2">
                      <Badge tone="info">goal</Badge>
                      <Link href={`/goals/${g.id}`} className="flex-1 truncate hover:underline">
                        {g.title}
                      </Link>
                      <span className="text-xs text-muted">{formatDate(g.targetDate, "d LLL")}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">No deadlines in the next week.</p>
              )}
            </Card>
          </div>
        </div>

        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="Today's timeline" subtitle={conflicts.size ? `${conflicts.size} items overlap` : undefined} action={<Link href="/calendar" className="text-sm text-muted hover:underline">Calendar →</Link>} />
            <DayTimeline items={timeline} dayStart={start} tz={tz} fromHour={Math.max(0, (ph ?? 9) - 1)} toHour={Math.min(24, (eh ?? 17) + 2)} />
          </Card>
          <Card>
            <CardHeader
              title="Habits today"
              subtitle={todayHabits.length ? `${todayHabits.filter((h) => h.doneToday).length} of ${todayHabits.length} done` : undefined}
              action={<Link href="/habits" className="text-sm text-muted hover:underline">Habits →</Link>}
            />
            {todayHabits.length || quitHabits.length ? (
              <ul className="space-y-2">
                {[...todayHabits, ...quitHabits].map((h) => (
                  <li key={h.habit.id} className="flex items-center gap-3">
                    <HabitLogControl size="sm" info={logInfo(h.habit)} date={today} done={h.doneToday} value={h.todayValue} />
                    <HabitBadge size="sm" emoji={h.habit.emoji} color={h.habit.color} />
                    <Link href={`/habits/${h.habit.id}`} className={h.doneToday && h.habit.kind === "build" ? "flex-1 truncate text-sm text-muted hover:underline" : "flex-1 truncate text-sm hover:underline"}>
                      {h.habit.title}
                    </Link>
                    {h.streak.current ? (
                      <span className="flex items-center gap-0.5 text-xs text-warn tabular-nums" title={h.habit.kind === "quit" ? `${h.streak.current} days clean` : `${h.streak.current} ${h.streak.unit} streak`}>
                        <Flame size={12} aria-hidden /> {h.streak.current}
                        <span className="sr-only">{h.habit.kind === "quit" ? " days clean" : ` ${h.streak.unit} streak`}</span>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                {habits.length ? "No habits due today." : <><Link href="/habits" className="underline">Add a habit</Link> to track it here.</>}
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
