import { Mail } from "lucide-react";
import { InvitationActions } from "@/components/together/goal-client";
import { GoalIcon, KindBadge } from "@/components/together/visuals";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { formatDate, formatInstant } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { listMyInvitations } from "@/server/services/shared-goals";

export const metadata = { title: "Invitations" };

export default async function InvitationsPage() {
  const { user, prefs } = await requireAuth();
  const invites = await listMyInvitations(user.id);
  return (
    <div className="space-y-5">
      <PageHeader title="Invitations" subtitle="Goals people have asked you to join." />
      {invites.length ? (
        <ul className="grid gap-3 md:grid-cols-2">
          {invites.map((i) => (
            <li key={i.id} className={`goal-${i.goal.color} goal-pop flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4`}>
              <div className="flex items-start gap-3">
                <GoalIcon icon={i.goal.icon} color={i.goal.color} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{i.goal.title}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                    <KindBadge kind={i.goal.kind} /> {i.inviterName} invited you · {i.people} {i.people === 1 ? "person" : "people"} so far
                  </p>
                </div>
              </div>
              {i.goal.purpose ? <p className="line-clamp-3 text-sm text-muted">“{i.goal.purpose}”</p> : null}
              <p className="text-xs text-muted">
                Target {formatDate(i.goal.targetDate, "d LLL yyyy")} · you'd join as {i.role === "admin" ? "an admin" : "a member"} · invitation expires{" "}
                {formatInstant(i.expiresAt, prefs.timezone, "d LLL")}
              </p>
              <InvitationActions inviteId={i.id} />
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No invitations right now" action={<LinkButton href="/together/new">Start a goal of your own</LinkButton>}>
          <span className="inline-flex items-center gap-1">
            <Mail size={14} aria-hidden /> When someone invites you to a goal, it shows up here.
          </span>
        </EmptyState>
      )}
    </div>
  );
}
