import Link from "next/link";
import { AlertTriangle, Heart, Mail, Plus, Users } from "lucide-react";
import { PersonalGoalTile, SharedGoalTile } from "@/components/together/visuals";
import { Card, EmptyState, LinkButton, PageHeader, Stat } from "@/components/ui";
import { findTemplate } from "@/lib/domain/goal-templates";
import { todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { loadGoalForest } from "@/server/services/goals";
import { listSharedGoals, pendingInvitationCount, type SharedGoalCard } from "@/server/services/shared-goals";

export const metadata = { title: "Together" };

const OPEN = new Set(["active", "not_started", "on_hold"]);
const ATTENTION = new Set(["behind", "at_risk", "overdue"]);

function Section({ title, icon, children, count }: { title: string; icon?: React.ReactNode; children: React.ReactNode; count: number }) {
  if (!count) return null;
  return (
    <section aria-labelledby={`sec-${title}`} className="space-y-3">
      <h2 id={`sec-${title}`} className="flex items-center gap-2 text-base font-semibold">
        {icon}
        {title} <span className="text-sm font-normal text-muted">{count}</span>
      </h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

const EXAMPLES = ["first-home", "bible-year", "reading-challenge", "couple-5k"].map((id) => findTemplate(id)!);

export default async function TogetherPage() {
  const { user, prefs } = await requireAuth();
  const today = todayIn(prefs.timezone);
  const [shared, forest, invitations] = await Promise.all([
    listSharedGoals(user.id, today),
    loadGoalForest(user.id, today),
    pendingInvitationCount(user.id),
  ]);
  const openShared = shared.filter((c) => OPEN.has(c.goal.status));
  const personal = forest.goals.filter((g) => !g.parentId && OPEN.has(g.status));
  const couples = openShared.filter((c) => c.goal.kind === "couple");
  const created = openShared.filter((c) => c.goal.kind === "shared" && c.role === "owner");
  const joined = openShared.filter((c) => c.goal.kind === "shared" && c.role !== "owner");
  const attention: SharedGoalCard[] = openShared.filter((c) => ATTENTION.has(c.pace) || c.people.some((p) => p.overdue > 0));
  const personalAttention = personal.filter((g) => ATTENTION.has(g.pace));
  const all = [...openShared.map((c) => c.progress.pct), ...personal.map((g) => g.progress.pct)];
  const avg = all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : 0;
  const completed = shared.filter((c) => c.goal.status === "completed").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Together"
        subtitle="Your goals, and the ones you're working on with the people who matter."
        actions={
          <>
            <LinkButton href="/together/invitations" size="sm">
              <Mail size={14} /> Invitations{invitations ? ` (${invitations})` : ""}
            </LinkButton>
            <LinkButton href="/together/new" variant="primary" size="sm">
              <Plus size={14} /> New goal
            </LinkButton>
          </>
        }
      />

      {invitations ? (
        <Link href="/together/invitations" className="flex items-center gap-3 rounded-xl border border-accent/40 bg-accent-soft p-3 text-sm hover:underline">
          <Mail size={18} className="text-accent" aria-hidden />
          <span>
            You have {invitations} invitation{invitations > 1 ? "s" : ""} waiting. Take a look and join in.
          </span>
        </Link>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Goals in progress" value={openShared.length + personal.length} hint={`${openShared.length} shared · ${personal.length} personal`} />
        <Stat label="People you work with" value={new Set(openShared.flatMap((c) => c.people.map((p) => p.userId)).filter((id) => id !== user.id)).size} />
        <Stat label="Average progress" value={`${avg}%`} />
        <Stat
          label="Shared goals completed"
          value={completed}
          hint={
            <Link href="/together/history" className="text-accent hover:underline">
              See history
            </Link>
          }
        />
      </div>

      {openShared.length === 0 ? (
        <Card>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="flex -space-x-2" aria-hidden>
              <span className="goal-rose goal-tint goal-ink inline-flex h-12 w-12 items-center justify-center rounded-full ring-2 ring-surface">
                <Heart size={22} />
              </span>
              <span className="goal-blue goal-tint goal-ink inline-flex h-12 w-12 items-center justify-center rounded-full ring-2 ring-surface">
                <Users size={22} />
              </span>
            </div>
            <div className="flex-1">
              <h2 className="font-semibold">Goals are easier together</h2>
              <p className="text-sm text-muted">Start a goal with your partner, friends or family. Everyone sees the progress, does their part, and celebrates together.</p>
            </div>
            <LinkButton href="/together/new" variant="primary">
              <Plus size={14} /> Start a shared goal
            </LinkButton>
          </div>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {EXAMPLES.map((e) => (
              <li key={e.id}>
                <Link
                  href={`/together/new?template=${e.id}`}
                  className="flex items-center gap-2 rounded-lg border border-border p-2.5 text-sm hover:bg-surface-2"
                >
                  {e.kind === "couple" ? <Heart size={14} className="text-muted" aria-hidden /> : <Users size={14} className="text-muted" aria-hidden />}
                  {e.title}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Section title="Needs attention" icon={<AlertTriangle size={16} className="text-warn" aria-hidden />} count={attention.length + personalAttention.length}>
        {attention.map((c) => (
          <SharedGoalTile key={c.goal.id} card={c} />
        ))}
        {personalAttention.map((g) => (
          <PersonalGoalTile key={g.id} goal={g} />
        ))}
      </Section>
      <Section title="Couples goals" icon={<Heart size={16} className="text-muted" aria-hidden />} count={couples.length}>
        {couples.map((c) => (
          <SharedGoalTile key={c.goal.id} card={c} />
        ))}
      </Section>
      <Section title="Goals I created with others" count={created.length}>
        {created.map((c) => (
          <SharedGoalTile key={c.goal.id} card={c} />
        ))}
      </Section>
      <Section title="Goals I'm part of" count={joined.length}>
        {joined.map((c) => (
          <SharedGoalTile key={c.goal.id} card={c} />
        ))}
      </Section>
      <section aria-labelledby="sec-personal" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="sec-personal" className="text-base font-semibold">
            My personal goals <span className="text-sm font-normal text-muted">{personal.length}</span>
          </h2>
          <Link href="/goals" className="text-sm text-accent underline">
            Open goal hierarchy
          </Link>
        </div>
        {personal.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {personal.map((g) => (
              <PersonalGoalTile key={g.id} goal={g} />
            ))}
          </div>
        ) : (
          <EmptyState title="No personal goals yet">Create one from New goal and choose “Just me”.</EmptyState>
        )}
      </section>
    </div>
  );
}
