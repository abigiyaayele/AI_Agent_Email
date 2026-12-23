import Link from "next/link";
import { CalendarCheck, Heart, Plus } from "lucide-react";
import { FeedComposer } from "@/components/together/activity-feed";
import { Avatar, SharedGoalTile } from "@/components/together/visuals";
import { Card, CardHeader, cn, EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { describeActivity, timeAgo } from "@/lib/domain/activity";
import { todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { getCoupleSpace, type CoupleDay } from "@/server/services/collaboration";

export const metadata = { title: "Us" };

export default async function CouplePage() {
  const { user, prefs } = await requireAuth();
  const tz = prefs.timezone;
  const today = todayIn(tz);
  const now = new Date();
  const space = await getCoupleSpace(user.id, { today, tz, weekStartsOn: prefs.weekStartsOn }, now);

  if (!space || !space.partner) {
    return (
      <div className="space-y-6">
        <PageHeader title="Us" subtitle="A shared space for you and your partner." />
        <Card>
          <EmptyState
            title={space?.goals.length ? "Waiting for your partner to join" : "Start a goal with your partner"}
            action={
              space?.goals.length ? (
                <LinkButton href={`/together/${space.goals[0]!.goal.id}?tab=people`}>See the invitation</LinkButton>
              ) : (
                <LinkButton variant="primary" href="/together/new?kind=couple">
                  <Heart size={14} /> Create a couples goal
                </LinkButton>
              )
            }
          >
            {space?.goals.length
              ? "Once they accept your invitation, you'll see each other's day, your shared goals and little wins here."
              : "Save for something together, build a habit as a pair, or plan your future. Once your partner joins, this page shows both of your days side by side."}
          </EmptyState>
        </Card>
      </div>
    );
  }

  const p = space.partner;
  const latestGoal = space.goals[0];
  const wins = space.activity.filter((a) => a.type === "activity" && a.kind !== "task_added" && a.kind !== "participant_left");
  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <span className="flex">
              <Avatar id={user.id} name={user.name} email={user.email} size={36} />
              <span className="-ml-2">
                <Avatar id={p.userId} name={p.name} email={p.email} size={36} />
              </span>
            </span>
            You &amp; {p.name.split(" ")[0] || p.email}
          </span>
        }
        subtitle="Your shared goals, today's plans and the little wins along the way."
        actions={
          <LinkButton variant="primary" href="/together/new?kind=couple">
            <Plus size={14} /> New goal together
          </LinkButton>
        }
      />

      <div className="grid gap-4 md:grid-cols-2">
        {space.days.map((d) => (
          <DayCard key={d.userId} d={d} me={user.id} />
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <section aria-labelledby="our-goals" className="space-y-3 lg:col-span-3">
          <div className="flex items-center gap-4">
            <h2 id="our-goals" className="flex-1 text-base font-semibold">
              Our goals <span className="text-sm font-normal text-muted">{space.goals.length}</span>
            </h2>
            {space.combinedPct !== null && space.goals.length > 1 ? (
              <span className="text-sm text-muted">
                <span className="font-semibold text-fg tabular-nums">{space.combinedPct}%</span> combined
              </span>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {space.goals.map((c) => (
              <SharedGoalTile key={c.goal.id} card={c} />
            ))}
          </div>
        </section>
        <div className="space-y-5 lg:col-span-2">
          {latestGoal ? (
            <Card>
              <CardHeader title={`Send ${p.name.split(" ")[0] || "your partner"} some love`} subtitle={`Posted to “${latestGoal.goal.title}”.`} />
              <FeedComposer goalId={latestGoal.goal.id} partnerName={p.name.split(" ")[0] || null} />
            </Card>
          ) : null}
          <Card>
            <CardHeader title="Recent wins" />
            {wins.length ? (
              <ul className="space-y-3">
                {wins.map((a) =>
                  a.type === "activity" ? (
                    <li key={a.id} className="flex gap-2.5 text-sm">
                      {a.actor ? <Avatar id={a.actor.id} name={a.actor.name} size={26} /> : null}
                      <div className="min-w-0 flex-1">
                        <p>
                          <span className="font-medium">{a.actor?.id === user.id ? "You" : (a.actor?.name ?? "Someone")}</span> {describeActivity(a.kind, a.payload)}
                          {a.reactions.length ? <span className="ml-1">{a.reactions.map((r) => r.emoji).join("")}</span> : null}
                        </p>
                        <p className="text-xs text-muted">
                          {timeAgo(a.at, now, tz)} ·{" "}
                          <Link href={`/together/${"goalId" in a ? a.goalId : ""}?tab=activity`} className="hover:underline">
                            {space.goals.find((g) => "goalId" in a && g.goal.id === a.goalId)?.goal.title ?? "Open"}
                          </Link>
                        </p>
                      </div>
                    </li>
                  ) : null,
                )}
              </ul>
            ) : (
              <p className="text-sm text-muted">Finished tasks and milestones from your goals show up here.</p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function DayCard({ d, me }: { d: CoupleDay; me: string }) {
  const done = d.today.filter((t) => t.done).length;
  return (
    <Card>
      <div className="flex items-center gap-3">
        <Avatar id={d.userId} name={d.name} email={d.email} size={40} />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">{d.userId === me ? "Your day" : `${d.name.split(" ")[0] || d.email}'s day`}</h2>
          <p className="text-sm text-muted">{d.today.length ? `${done} of ${d.today.length} done today` : "Nothing planned today"}</p>
        </div>
        <div className="text-right text-xs text-muted">
          <p className="text-lg font-semibold text-fg tabular-nums">{d.weekPct ?? 0}%</p>
          this week
        </div>
      </div>
      {d.today.length ? (
        <ul className="mt-3 divide-y divide-border">
          {d.today.map((t, i) => (
            <li key={i} className="flex items-center gap-2 py-1.5 text-sm">
              <CalendarCheck size={14} className={cn("shrink-0", t.done ? "text-ok" : "text-muted")} aria-hidden />
              <span className={cn("min-w-0 flex-1 truncate", t.done && "text-muted line-through")}>{t.title ?? "A task"}</span>
              <span className="sr-only">{t.done ? "done" : "not done yet"}</span>
              <span className="max-w-32 truncate text-xs text-muted">{t.goalTitle}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
