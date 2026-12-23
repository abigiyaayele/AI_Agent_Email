import Link from "next/link";
import { AcceptLinkButton } from "@/components/together/goal-client";
import { GoalIcon, KindBadge } from "@/components/together/visuals";
import { Card, LinkButton } from "@/components/ui";
import { formatDate } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { getInvitePreview } from "@/server/services/shared-goals";

export const metadata = { title: "Invitation" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = decodeURIComponent(raw);
  const { user } = await requireAuth();
  const preview = token.length >= 20 && token.length <= 200 ? await getInvitePreview(token, user) : null;

  if (!preview) {
    return (
      <Card className="mx-auto mt-8 max-w-md text-center">
        <h1 className="text-lg font-semibold">Invitation not found</h1>
        <p className="mt-1 text-sm text-muted">The link may be incomplete. Ask the person who sent it for a new one.</p>
        <LinkButton href="/together" className="mt-4">
          Go to Together
        </LinkButton>
      </Card>
    );
  }

  return (
    <Card className={`goal-${preview.color} mx-auto mt-8 max-w-md text-center`}>
      <div className="flex justify-center">
        <GoalIcon icon={preview.icon} color={preview.color} size="lg" />
      </div>
      <p className="mt-3 text-sm text-muted">{preview.inviterName} invited you to</p>
      <h1 className="text-xl font-semibold">{preview.title}</h1>
      <p className="mt-2 flex flex-wrap items-center justify-center gap-1.5 text-sm text-muted">
        <KindBadge kind={preview.kind} /> {preview.people} {preview.people === 1 ? "person" : "people"} · until {formatDate(preview.targetDate, "d LLL yyyy")}
      </p>
      <div className="mt-5">
        {preview.alreadyIn ? (
          <>
            <p className="text-sm">You're already part of this goal.</p>
            <LinkButton href={`/together/${preview.goalId}`} variant="primary" className="mt-3">
              Open the goal
            </LinkButton>
          </>
        ) : preview.stateMessage ? (
          <p role="alert" className="rounded-lg bg-warn-soft p-3 text-sm">
            {preview.stateMessage}
          </p>
        ) : preview.forSomeoneElse ? (
          <p role="alert" className="rounded-lg bg-warn-soft p-3 text-sm">
            This invitation was sent to a different email address. Sign out and sign in with that account to join.
          </p>
        ) : (
          <>
            <AcceptLinkButton token={token} />
            <p className="mt-3 text-xs text-muted">
              You'll join as {preview.role === "admin" ? "an admin" : "a member"}. You can leave at any time.
            </p>
          </>
        )}
      </div>
      <p className="mt-5 text-xs text-muted">
        Not now? <Link href="/together" className="underline">Go to Together</Link>
      </p>
    </Card>
  );
}
