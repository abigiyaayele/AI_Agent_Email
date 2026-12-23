import { CheckCircle2, Flame, Flag, Heart, MessageCircle, TrendingUp } from "lucide-react";
import { Card, CardHeader, cn } from "@/components/ui";
import { timeAgo } from "@/lib/domain/activity";
import type { Contribution, FeedEntry } from "@/server/services/collaboration";
import { ActivityFeed, ContributionChart, FeedComposer } from "./activity-feed";
import { Avatar, RoleBadge } from "./visuals";

type Props = {
  goalId: string;
  kind: "shared" | "couple" | "personal";
  me: string;
  tz: string;
  now: Date;
  feed: { entries: FeedEntry[]; nextBefore: Date | null };
  contributions: { contributions: Contribution[]; weeks: Record<string, string | number>[]; totalDone: number; unit: string; measured: boolean };
};

function amount(v: number, unit: string) {
  const n = v.toLocaleString("en", { maximumFractionDigits: 2 });
  return unit ? (unit.length <= 2 && /[^a-z]/i.test(unit) ? `${unit}${n}` : `${n} ${unit}`) : n;
}

/** The goal's Activity tab: the feed with cheers and comments, and what each person has contributed. */
export function ActivityTab({ goalId, kind, me, tz, now, feed, contributions: c }: Props) {
  const partner = kind === "couple" ? c.contributions.find((p) => p.userId !== me) : undefined;
  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <div className="space-y-5 lg:col-span-3">
        <Card>
          <CardHeader title={kind === "couple" ? "Your story so far" : "What's happening"} subtitle="Finished tasks, milestones and progress, with your comments and cheers." />
          <FeedComposer goalId={goalId} partnerName={partner?.name ?? null} />
          <div className="mt-4 border-t border-border pt-3">
            <ActivityFeed goalId={goalId} me={me} tz={tz} nowIso={now.toISOString()} entries={feed.entries} nextBefore={feed.nextBefore?.toISOString() ?? null} />
          </div>
        </Card>
      </div>
      <div className="space-y-5 lg:col-span-2">
        <Card>
          <CardHeader title="Contributions" subtitle={`${c.totalDone} task${c.totalDone === 1 ? "" : "s"} finished together so far.`} />
          <ul className="space-y-4">
            {c.contributions.map((p) => (
              <li key={p.userId}>
                <div className="flex items-center gap-3">
                  <Avatar id={p.userId} name={p.name} email={p.email} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {p.userId === me ? "You" : p.name || p.email}
                      {p.role !== "member" ? <RoleBadge role={p.role} /> : null}
                    </p>
                    <p className="text-xs text-muted">{p.lastActive ? `Active ${timeAgo(p.lastActive, now, tz)}` : "No activity yet"}</p>
                  </div>
                  <span className="text-lg font-semibold tabular-nums" title="Share of finished tasks">
                    {p.share}%
                  </span>
                </div>
                <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                  <span className="block h-full rounded-full bg-accent" style={{ width: `${p.share}%` }} />
                </span>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted">
                  <Stat icon={CheckCircle2} value={p.tasksDone} one="task done" many="tasks done" extra={p.tasksThisWeek ? `${p.tasksThisWeek} this week` : null} />
                  <Stat icon={Flame} value={p.streak} one="day streak" many="day streak" />
                  <Stat icon={Flag} value={p.milestones} one="milestone" many="milestones" />
                  {c.measured && p.progressUpdates ? <Stat icon={TrendingUp} text={`${amount(p.valueAdded, c.unit)} added`} /> : null}
                  <Stat icon={Heart} value={p.cheers} one="cheer sent" many="cheers sent" />
                  <Stat icon={MessageCircle} value={p.comments} one="comment" many="comments" />
                </dl>
              </li>
            ))}
          </ul>
        </Card>
        <Card>
          <CardHeader title="Finished tasks per week" subtitle="Last 8 weeks" />
          <ContributionChart weeks={c.weeks} people={c.contributions.map((p) => ({ userId: p.userId, name: p.userId === me ? "You" : p.name }))} />
        </Card>
      </div>
    </div>
  );
}

function Stat({ icon: Icon, value, one, many, extra, text }: { icon: typeof Flame; value?: number; one?: string; many?: string; extra?: string | null; text?: string }) {
  const label = text ?? `${value} ${value === 1 ? one : many}`;
  return (
    <div className="flex items-center gap-1.5">
      <Icon size={12} className="shrink-0" aria-hidden />
      <dt className="sr-only">{text ? "Progress added" : many}</dt>
      <dd className={cn(value || text ? "text-fg" : undefined)}>
        {label}
        {extra ? <span className="text-muted"> · {extra}</span> : null}
      </dd>
    </div>
  );
}
