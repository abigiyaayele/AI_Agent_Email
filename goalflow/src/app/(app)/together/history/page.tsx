import Link from "next/link";
import { CalendarCheck2, CheckCircle2, Flag, MessageCircle, Trophy } from "lucide-react";
import { AvatarStack, GoalIcon, KindBadge } from "@/components/together/visuals";
import { Badge, EmptyState, LinkButton, PageHeader, Stat } from "@/components/ui";
import { formatDate, todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { listGoalHistory } from "@/server/services/goal-progress";

export const metadata = { title: "Goal history" };

/** Shared goals that are finished or were abandoned, with the numbers they ended on. */
export default async function GoalHistoryPage() {
  const { user, prefs } = await requireAuth();
  const items = await listGoalHistory(user.id, todayIn(prefs.timezone));
  const done = items.filter((i) => i.goal.status === "completed");
  const tasks = items.reduce((n, i) => n + i.tasksDone, 0);
  return (
    <div className="space-y-6">
      <nav aria-label="Breadcrumb" className="text-sm text-muted">
        <Link href="/together" className="hover:underline">
          Together
        </Link>
      </nav>
      <PageHeader title="Goal history" subtitle="Shared goals you finished or stopped, and how they went." />
      {items.length ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Stat label="Goals completed" value={done.length} hint={done.length ? `${done.filter((i) => i.early).length} on or before the target date` : undefined} />
            <Stat label="Tasks finished in them" value={tasks} />
            <Stat label="Abandoned" value={items.length - done.length} />
          </div>
          <ul className="space-y-3">
            {items.map((i) => {
              const g = i.goal;
              return (
                <li key={g.id} className={`goal-${g.color} rounded-2xl border border-border bg-surface p-4`}>
                  <div className="flex flex-wrap items-start gap-3">
                    <GoalIcon icon={g.icon} color={g.color} />
                    <div className="min-w-0 flex-1 basis-56">
                      <Link href={`/together/${g.id}`} className="font-semibold hover:underline">
                        {g.title}
                      </Link>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                        <KindBadge kind={g.kind} />
                        {g.status === "completed" ? (
                          <Badge tone="ok">
                            <CheckCircle2 size={12} aria-hidden /> Completed {formatDate(i.endedOn, "d LLL yyyy")}
                          </Badge>
                        ) : (
                          <Badge>Abandoned {formatDate(i.endedOn, "d LLL yyyy")}</Badge>
                        )}
                        {i.early === true ? <Badge tone="accent">On time</Badge> : i.early === false ? <Badge tone="warn">After the target date</Badge> : null}
                      </div>
                    </div>
                    <p className="text-2xl font-semibold tabular-nums">{i.progress.pct}%</p>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-4">
                    <div className="flex items-center gap-1.5">
                      <CalendarCheck2 size={14} className="text-muted" aria-hidden />
                      <dt className="sr-only">Took</dt>
                      <dd>
                        {i.days} day{i.days === 1 ? "" : "s"}
                      </dd>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 size={14} className="text-muted" aria-hidden />
                      <dt className="sr-only">Tasks</dt>
                      <dd>
                        {i.tasksDone} task{i.tasksDone === 1 ? "" : "s"} done
                      </dd>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Flag size={14} className="text-muted" aria-hidden />
                      <dt className="sr-only">Milestones</dt>
                      <dd>
                        {i.milestonesDone}/{i.milestonesTotal} milestones
                      </dd>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <MessageCircle size={14} className="text-muted" aria-hidden />
                      <dt className="sr-only">Messages</dt>
                      <dd>
                        {i.messages} comment{i.messages === 1 ? "" : "s"} and cheers
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-sm">
                    <AvatarStack people={i.people} />
                    {i.topContributor ? (
                      <span className="flex items-center gap-1.5 text-muted">
                        <Trophy size={14} className="text-warn" aria-hidden /> Most tasks: <span className="text-fg">{i.topContributor.name}</span> ({i.topContributor.done})
                      </span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <EmptyState
          title="Nothing here yet"
          action={
            <LinkButton href="/together" size="sm">
              Back to your goals
            </LinkButton>
          }
        >
          When a shared goal is marked completed or abandoned in its settings, it shows up here with its final numbers.
        </EmptyState>
      )}
    </div>
  );
}
