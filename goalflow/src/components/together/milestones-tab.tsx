import { CalendarCheck2, CheckCircle2, Flag, Gauge, Target } from "lucide-react";
import { Badge, Card, CardHeader, cn, EmptyState } from "@/components/ui";
import { formatDate } from "@/lib/domain/periods";
import type { MilestonesView } from "@/server/services/goal-progress";
import { AddMilestoneForm, DeleteMilestone, MilestoneCheck, ProgressVsPlanChart } from "./milestones-client";
import { Avatar } from "./visuals";

const STATE_LABEL = { done: "Reached", overdue: "Overdue", current: "Up next", upcoming: "Later" } as const;
const monthLabel = (m: string) => formatDate(`${m}-01`, "LLLL yyyy");

function amount(v: number, unit: string) {
  const n = v.toLocaleString("en", { maximumFractionDigits: 2 });
  return unit ? (unit.length <= 2 && /[^a-z]/i.test(unit) ? `${unit}${n}` : `${n} ${unit}`) : n;
}

/** The goal's Milestones tab: the road so far, this month's objectives, and where things are heading. */
export function MilestonesTab({ v, today, me }: { v: MilestonesView; today: string; me: string }) {
  const g = v.goal;
  const thisMonth = today.slice(0, 7);
  const months = v.months.map((m) => ({ value: m, label: monthLabel(m) }));
  const defaultMonth = v.months.includes(thisMonth) ? thisMonth : (v.months[0] ?? thisMonth);
  const f = v.forecast;
  const last = v.chart.at(-1);
  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <div className="space-y-5 lg:col-span-3">
        <Card>
          <CardHeader title="Milestones" subtitle={v.stats.milestonesTotal ? `${v.stats.milestonesDone} of ${v.stats.milestonesTotal} reached` : "Checkpoints on the way to the goal."} action={<Flag size={16} className="text-muted" aria-hidden />} />
          {v.milestones.length ? (
            <ol className="relative ml-2 border-l-2 border-border">
              {v.milestones.map((m) => (
                <li key={m.id} className="relative pb-4 pl-5 last:pb-0">
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-1 -left-[9px] h-4 w-4 rounded-full border-2 border-surface",
                      m.state === "done" ? "bg-ok" : m.state === "overdue" ? "bg-danger" : m.state === "current" ? "bg-accent" : "bg-border",
                    )}
                  />
                  <div className="flex items-start gap-2">
                    <MilestoneCheck goalId={g.id} id={m.id} title={m.title} done={Boolean(m.completedAt)} disabled={!m.canToggle} />
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-sm font-medium", m.completedAt && "text-muted line-through")}>{m.title}</p>
                      <p className="text-xs text-muted">
                        <span className={cn(m.state === "overdue" && "text-danger", m.state === "current" && "text-accent")}>{STATE_LABEL[m.state]}</span>
                        {m.dueDate ? ` · ${m.completedAt ? "due" : "by"} ${formatDate(m.dueDate, "d LLL yyyy")}` : ""}
                        {m.completedAt ? ` · ${m.completedBy ? `by ${m.completedBy}, ` : ""}${m.onTime === false ? "late" : m.onTime ? "on time" : formatDate(m.completedAt.toISOString().slice(0, 10), "d LLL")}` : ""}
                        {m.tasksTotal ? ` · ${m.tasksDone}/${m.tasksTotal} tasks` : ""}
                      </p>
                    </div>
                    {v.manage ? <DeleteMilestone goalId={g.id} id={m.id} title={m.title} /> : null}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState title="No milestones yet">Break the goal into a few checkpoints so everyone can see the road ahead.</EmptyState>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Monthly objectives"
            subtitle={v.stats.objectivesTotal ? `${v.stats.objectivesDone} of ${v.stats.objectivesTotal} hit` : "A target for each month, for everyone or for one person."}
            action={<CalendarCheck2 size={16} className="text-muted" aria-hidden />}
          />
          {v.objectives.length ? (
            <div className="space-y-4">
              {v.objectives.map((group) => (
                <section key={group.month} aria-label={monthLabel(group.month)}>
                  <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
                    {monthLabel(group.month)}
                    {group.month === thisMonth ? <Badge tone="accent">This month</Badge> : null}
                  </h3>
                  <ul className="divide-y divide-border rounded-xl border border-border">
                    {group.items.map((o) => {
                      const pct = o.completedAt ? 100 : o.tasksTotal ? Math.round((o.tasksDone / o.tasksTotal) * 100) : 0;
                      const missed = !o.completedAt && o.dueDate !== null && o.dueDate < today;
                      return (
                        <li key={o.id} className="flex items-start gap-2 p-2.5">
                          <MilestoneCheck
                            goalId={g.id}
                            id={o.id}
                            title={o.title}
                            done={Boolean(o.completedAt)}
                            disabled={!o.canToggle}
                            lockedReason={o.assignee ? `Only ${o.assignee.name}, an owner or an admin can tick this off` : undefined}
                          />
                          <div className="min-w-0 flex-1">
                            <p className={cn("text-sm", o.completedAt && "text-muted line-through")}>
                              {o.title}
                              {o.targetValue !== null ? <span className="text-muted"> · target {amount(o.targetValue, g.unit)}</span> : null}
                            </p>
                            <p className="text-xs text-muted">
                              {o.assignee ? (o.assignee.id === me ? "Yours" : `${o.assignee.name}'s`) : "Everyone"}
                              {o.completedAt ? ` · done${o.completedBy ? ` by ${o.completedBy}` : ""}` : missed ? <span className="text-danger"> · missed</span> : ""}
                              {o.tasksTotal ? ` · ${o.tasksDone}/${o.tasksTotal} tasks` : ""}
                            </p>
                            {o.tasksTotal && !o.completedAt ? (
                              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${o.title} progress`}>
                                <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
                              </div>
                            ) : null}
                          </div>
                          {o.assignee ? <Avatar id={o.assignee.id} name={o.assignee.name} size={24} /> : null}
                          {v.manage ? <DeleteMilestone goalId={g.id} id={o.id} title={o.title} /> : null}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          ) : (
            <EmptyState title="No objectives yet">Set a target for this month, like “Save $500” or “Read 4 books”, and give it to one person or to everyone.</EmptyState>
          )}
        </Card>

        {v.manage ? (
          <Card>
            <CardHeader title="Add a milestone or objective" />
            <AddMilestoneForm goalId={g.id} months={months} people={v.people} unit={g.unit} defaultMonth={defaultMonth} />
          </Card>
        ) : null}
      </div>

      <div className="space-y-5 lg:col-span-2">
        <Card>
          <CardHeader title="Progress over time" subtitle="Your progress against an even pace to the target date." />
          <ProgressVsPlanChart points={v.chart.map((p) => ({ label: formatDate(p.day, "d LLL"), pct: p.pct, expected: p.expected }))} />
        </Card>
        <Card>
          <CardHeader title="Where you're heading" action={<Gauge size={16} className="text-muted" aria-hidden />} />
          <p className="text-sm">
            {f.verdict === "done"
              ? "You made it. This goal is at 100%."
              : f.verdict === "too_early"
                ? "Record progress a few more times and a forecast appears here."
                : f.verdict === "stalled"
                  ? "Progress hasn't moved in the last four weeks. A small step this week gets things going again."
                  : f.verdict === "on_track"
                    ? `At this pace you'll finish around ${formatDate(f.projectedDate!, "d LLL yyyy")}, on or before the target date.`
                    : `At this pace you'll finish around ${formatDate(f.projectedDate!, "d LLL yyyy")}, after the target date of ${formatDate(g.targetDate, "d LLL yyyy")}.`}
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-surface-2 p-3">
              <dt className="text-xs text-muted">Now</dt>
              <dd className="text-lg font-semibold tabular-nums">{Math.round(last?.pct ?? 0)}%</dd>
            </div>
            <div className="rounded-xl bg-surface-2 p-3">
              <dt className="text-xs text-muted">Planned by today</dt>
              <dd className="text-lg font-semibold tabular-nums">{Math.round(last?.expected ?? 0)}%</dd>
            </div>
            <div className="rounded-xl bg-surface-2 p-3">
              <dt className="text-xs text-muted">Recent pace</dt>
              <dd className="text-lg font-semibold tabular-nums">{f.verdict === "too_early" ? "Not yet" : `${f.perWeek} pts/week`}</dd>
            </div>
            <div className="rounded-xl bg-surface-2 p-3">
              <dt className="text-xs text-muted">Needed from now</dt>
              <dd className="text-lg font-semibold tabular-nums">{f.neededPerWeek} pts/week</dd>
            </div>
          </dl>
        </Card>
        <Card>
          <CardHeader title="Milestone record" action={<Target size={16} className="text-muted" aria-hidden />} />
          <ul className="space-y-2 text-sm">
            <li className="flex items-center gap-2">
              <CheckCircle2 size={16} className="text-ok" aria-hidden /> {v.stats.onTime} reached on time
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 size={16} className="text-muted" aria-hidden /> {v.stats.late} reached late
            </li>
            <li className={cn("flex items-center gap-2", v.stats.overdue && "text-danger")}>
              <Flag size={16} aria-hidden /> {v.stats.overdue} overdue
            </li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
