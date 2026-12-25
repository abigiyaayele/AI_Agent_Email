import Link from "next/link";
import { Mail } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { listSharedGoals, pendingInvitationCount } from "@/server/services/shared-goals";
import { AvatarStack, GoalIcon, ProgressRing } from "./visuals";

/** Data for the Together card. The dashboard starts this as soon as it knows who you are, so it loads alongside everything else. */
export function loadTogetherSummary(userId: string, today: string) {
  return Promise.all([listSharedGoals(userId, today), pendingInvitationCount(userId)]);
}

/** Dashboard card: the shared goals you're in, how far along they are, and who's with you. */
export async function TogetherSummary({ data }: { data: ReturnType<typeof loadTogetherSummary> }) {
  const [cards, invitations] = await data;
  const open = cards.filter((c) => c.goal.status === "active" || c.goal.status === "not_started" || c.goal.status === "on_hold");
  if (!open.length && !invitations) return null;
  return (
    <Card>
      <CardHeader title="Together" action={<Link href="/together" className="text-sm text-muted hover:underline">All shared goals →</Link>} />
      {invitations ? (
        <Link href="/together/invitations" className="mb-3 flex items-center gap-2 rounded-lg bg-accent-soft p-2.5 text-sm hover:underline">
          <Mail size={16} className="text-accent" aria-hidden /> {invitations} invitation{invitations > 1 ? "s" : ""} waiting for you
        </Link>
      ) : null}
      <ul className="divide-y divide-border">
        {open.slice(0, 4).map((c) => (
          <li key={c.goal.id}>
            <Link href={`/together/${c.goal.id}`} className="flex items-center gap-3 py-2.5 hover:bg-surface-2">
              <GoalIcon icon={c.goal.icon} color={c.goal.color} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{c.goal.title}</p>
                <p className="truncate text-xs text-muted">{c.nextMilestone ? `Next: ${c.nextMilestone.title}` : `${c.daysLeft >= 0 ? c.daysLeft : 0} days left`}</p>
              </div>
              <AvatarStack people={c.people} max={3} />
              <ProgressRing pct={c.progress.pct} color={c.goal.color} size={40} label={`${c.goal.title}: ${c.progress.pct}% complete`} />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
