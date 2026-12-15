import Link from "next/link";
import { CheckCircle2, Circle, TrendingDown, TrendingUp, Minus } from "lucide-react";
import { PeriodProgressChart, TrendChart, WeekdayChart } from "@/components/progress/charts";
import { Card, CardHeader, EmptyState, LinkButton, PageHeader, ProgressBar, Stat, cn } from "@/components/ui";
import { productivityTrend, rollingAverage } from "@/lib/domain/productivity";
import { formatDate, formatInstant, todayIn } from "@/lib/domain/periods";
import { WEEKDAYS } from "@/lib/format";
import { requireAuth } from "@/server/auth/session";
import { progressOverview } from "@/server/services/progress";

export const metadata = { title: "Progress" };

const TREND_RANGES = [
  ["30", "30 days"],
  ["90", "90 days"],
] as const;

const pctText = (v: number | null) => (v === null ? "–" : `${Math.round(v)}%`);

export default async function ProgressPage({ searchParams }: { searchParams: Promise<{ trend?: string }> }) {
  const { user, prefs } = await requireAuth();
  const sp = await searchParams;
  const tz = prefs.timezone;
  const today = todayIn(tz);
  const trendDays = sp.trend === "90" ? 90 : 30;
  const p = await progressOverview(user.id, prefs, today, trendDays);
  const trend = productivityTrend(p.trend, trendDays);
  const recent = p.trend.slice(-trendDays);
  const avg = rollingAverage(p.trend.map((d) => d.completed)).slice(-trendDays);
  const trendData = recent.map((d, i) => ({ label: formatDate(d.date, trendDays > 30 ? "d LLL" : "EEE d"), completed: d.completed, avg: avg[i]! }));
  const TrendIcon = trend.direction === "up" ? TrendingUp : trend.direction === "down" ? TrendingDown : Minus;
  const empty = p.totals.done === 0 && p.totals.open === 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Progress"
        subtitle={formatDate(today, "cccc, d LLLL yyyy")}
        actions={
          <LinkButton size="sm" href="/analytics">
            Focus time analytics
          </LinkButton>
        }
      />

      {empty ? <EmptyState title="No tasks yet" action={<LinkButton href="/today" variant="primary" size="sm">Plan my day</LinkButton>}>Plan and complete tasks; your progress fills in here.</EmptyState> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Today's completion" value={pctText(p.today.pct)} hint={p.today.planned ? `${p.today.done} of ${p.today.planned} planned tasks` : "nothing planned today"} />
        <Stat label="Completed vs pending today" value={`${p.today.done} / ${p.today.pending}`} hint="done / still to do" />
        <Stat label="Total tasks completed" value={p.totals.done.toLocaleString()} hint={`${p.week.completed} this week · ${p.month.completed} this month${p.totals.since ? ` · since ${formatDate(p.totals.since, "LLL yyyy")}` : ""}`} />
        <Stat label="Open tasks" value={p.totals.open} hint={p.totals.overdue ? `${p.totals.overdue} overdue` : "nothing overdue"} />
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader title="Today" action={<Link href="/today" className="text-sm text-muted hover:underline">My Day →</Link>} />
          <div className="mb-1 flex items-baseline justify-between text-sm">
            <span>
              <span className="text-2xl font-semibold tabular-nums">{pctText(p.today.pct)}</span> <span className="text-muted">complete</span>
            </span>
            <span className="text-muted tabular-nums">
              {p.today.done} done · {p.today.pending} pending
            </span>
          </div>
          <ProgressBar value={p.today.pct ?? 0} label="Today's completion" />
          {p.todayTasks.length ? (
            <ul className="mt-4 max-h-72 space-y-1.5 overflow-y-auto text-sm">
              {p.todayTasks.map((t) => (
                <li key={t.id} className="flex items-center gap-2">
                  {t.status === "done" ? <CheckCircle2 size={16} className="shrink-0 text-ok" aria-label="Done" /> : <Circle size={16} className="shrink-0 text-muted" aria-label="Pending" />}
                  <Link href={`/tasks/${t.id}`} className={cn("flex-1 truncate hover:underline", t.status === "done" && "text-muted line-through")}>
                    {t.title}
                  </Link>
                  {t.scheduledStart ? <span className="text-xs text-muted tabular-nums">{formatInstant(t.scheduledStart, tz, "HH:mm")}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-muted">Nothing planned for today.</p>
          )}
        </Card>
        <Card className="lg:col-span-3">
          <CardHeader
            title="This week"
            subtitle={`${formatDate(p.week.start, "d LLL")} – ${formatDate(p.week.end, "d LLL")} · ${pctText(p.week.pct)} of ${p.week.planned} planned tasks done`}
            action={<Link href={`/plan/week?date=${p.week.start}`} className="text-sm text-muted hover:underline">Weekly plan →</Link>}
          />
          <PeriodProgressChart
            ariaLabel="Completed and not completed tasks per day this week"
            data={p.week.days.map((d) => ({ ...d, label: formatDate(d.date, "EEE d"), href: `/plan/day?date=${d.date}` }))}
          />
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Weekly progress" subtitle="Last 12 weeks. Select a week to review it." />
          <PeriodProgressChart ariaLabel="Weekly completed tasks and completion rate" data={p.weeks.map((w) => ({ ...w, label: formatDate(w.start, "d LLL"), href: `/plan/week?date=${w.start}` }))} />
        </Card>
        <Card>
          <CardHeader title="Monthly progress" subtitle="Last 12 months. Select a month to review it." />
          <PeriodProgressChart ariaLabel="Monthly completed tasks and completion rate" data={p.months.map((m) => ({ ...m, label: formatDate(m.start, "LLL"), href: `/plan/month?date=${m.start}` }))} />
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Productivity trends"
          subtitle="Tasks completed per day, planned or not."
          action={
            <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Trend range">
              {TREND_RANGES.map(([d, l]) => (
                <Link key={d} href={`/progress?trend=${d}`} aria-current={trendDays === Number(d) ? "true" : undefined} className={cn("rounded-md px-2.5 py-1 text-sm", trendDays === Number(d) && "bg-accent-soft text-accent")}>
                  {l}
                </Link>
              ))}
            </div>
          }
        />
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label="Completed per day"
            value={
              <span className="flex items-center gap-1.5">
                {trend.recentAvg}
                <TrendIcon size={18} aria-hidden className={trend.direction === "up" ? "text-ok" : trend.direction === "down" ? "text-danger" : "text-muted"} />
              </span>
            }
            hint={trend.changePct === null ? `previous ${trendDays} days: ${trend.previousAvg}` : `${trend.changePct > 0 ? "+" : ""}${trend.changePct}% vs previous ${trendDays} days (${trend.previousAvg})`}
          />
          <Stat label={`Completed, last ${trendDays} days`} value={recent.reduce((n, d) => n + d.completed, 0)} hint={`${recent.filter((d) => d.completed > 0).length} active days`} />
          <Stat label="Most productive day" value={trend.bestWeekday ? WEEKDAYS[trend.bestWeekday - 1]!.long : "–"} hint={trend.bestWeekday ? `${trend.byWeekday[trend.bestWeekday - 1]!.avg} tasks on average` : "needs completed tasks"} />
          <Stat label="Active-day streak" value={`${trend.activeStreak} day${trend.activeStreak === 1 ? "" : "s"}`} hint="days in a row with a task completed" />
        </div>
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <TrendChart data={trendData} />
          </div>
          <div>
            <p className="mb-1 text-sm font-medium">By weekday</p>
            <WeekdayChart data={trend.byWeekday.map((w) => ({ label: WEEKDAYS[w.weekday - 1]!.short, avg: w.avg }))} />
          </div>
        </div>
      </Card>
    </div>
  );
}
