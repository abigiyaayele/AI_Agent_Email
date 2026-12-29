import Link from "next/link";
import { CalendarClock, Network, PiggyBank, Target } from "lucide-react";
import { Badge, Card, EmptyState, Stat, cn } from "@/components/ui";
import { ContributeButton, SavingsGoalButton, SavingsGoalMenu } from "@/components/money/money-client";
import { Amount, Ring } from "@/components/money/money-bits";
import { MoneyHeader } from "@/components/money/money-tabs";
import { formatMoney, projectedFinish, savingsProgress, toBase } from "@/lib/domain/money";
import { formatDate, todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { listSavingsGoals, moneySetup } from "@/server/services/money";

export const metadata = { title: "Savings goals" };

const PRIORITY_TONE = { high: "danger", medium: "warn", low: "neutral" } as const;

export default async function SavingsGoalsPage({ searchParams }: { searchParams: Promise<{ archived?: string }> }) {
  const { user, prefs } = await requireAuth();
  const sp = await searchParams;
  const archived = sp.archived === "1";
  const today = todayIn(prefs.timezone);
  const settings = await moneySetup(user.id);
  const goals = await listSavingsGoals(user.id, { archived });
  const cur = settings.currency;
  const rows = goals.map((g) => ({ g, p: savingsProgress(g.targetAmount, g.savedAmount, g.targetDate, today), finish: projectedFinish(g.targetAmount, g.savedAmount, g.monthlyContribution, today) }));
  const saved = goals.reduce((n, g) => n + (toBase(g.savedAmount, g.currency, cur, settings.rates) ?? 0), 0);
  const target = goals.reduce((n, g) => n + (toBase(g.targetAmount, g.currency, cur, settings.rates) ?? 0), 0);
  const monthly = goals.filter((g) => !g.completedAt).reduce((n, g) => n + (toBase(g.monthlyContribution ?? 0, g.currency, cur, settings.rates) ?? 0), 0);

  return (
    <div className="space-y-5">
      <MoneyHeader
        title={archived ? "Archived savings goals" : "Savings & financial goals"}
        subtitle={archived ? <Link href="/lifestyle/money/goals" className="hover:underline">← Back to active goals</Link> : "Save for what matters, one contribution at a time."}
        actions={archived ? undefined : <SavingsGoalButton currency={cur} />}
      />

      {!archived && goals.length ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat tone="green" icon={<PiggyBank size={18} />} label="Saved" value={formatMoney(saved, cur, { compact: true })} hint={`across ${goals.length} goal${goals.length === 1 ? "" : "s"}`} />
          <Stat tone="violet" icon={<Target size={18} />} label="Targets" value={formatMoney(target, cur, { compact: true })} hint={target ? `${Math.round((saved / target) * 100)}% there` : undefined} />
          <Stat tone="sky" icon={<CalendarClock size={18} />} label="Planned each month" value={formatMoney(monthly, cur, { compact: true })} hint={settings.monthlyIncome ? `${Math.round((monthly / settings.monthlyIncome) * 100)}% of income` : undefined} />
          <Stat tone="orange" icon={<Network size={18} />} label="In your goals" value={goals.filter((g) => g.goalId).length} hint="tracked in the Goal Hierarchy" />
        </div>
      ) : null}

      {rows.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map(({ g, p, finish }) => {
            const late = g.targetDate && finish && finish > g.targetDate;
            return (
              <article key={g.id} className={cn("lift relative flex flex-col overflow-hidden rounded-2xl border border-border bg-surface p-5", `pop-${g.color}`)}>
                <span className="goal-tint absolute inset-x-0 top-0 h-20" aria-hidden />
                <div className="relative flex items-start gap-4">
                  <Ring pct={p.pct} color={g.color} size={76}>
                    <span className="text-2xl">{g.emoji}</span>
                  </Ring>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="truncate text-base font-semibold">{g.name}</h2>
                      <Badge tone={PRIORITY_TONE[g.priority]}>{g.priority}</Badge>
                      {g.completedAt ? <Badge tone="ok">Reached 🎉</Badge> : null}
                    </div>
                    <p className="mt-1 text-2xl font-bold tabular-nums">{Math.round(p.pct)}%</p>
                    <p className="text-sm text-muted tabular-nums">
                      <Amount value={g.savedAmount} currency={g.currency} className="text-fg" /> of {formatMoney(g.targetAmount, g.currency)}
                    </p>
                  </div>
                </div>
                <dl className="relative mt-4 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <div>
                    <dt className="text-xs text-muted">Still to save</dt>
                    <dd className="font-medium tabular-nums">{formatMoney(p.left, g.currency)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Target date</dt>
                    <dd className="font-medium">{g.targetDate ? formatDate(g.targetDate, "d LLL yyyy") : "Not set"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Monthly contribution</dt>
                    <dd className="font-medium tabular-nums">{g.monthlyContribution ? formatMoney(g.monthlyContribution, g.currency) : "Not set"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">{p.neededPerMonth !== null ? "Needed per month" : "Reached by"}</dt>
                    <dd className={cn("font-medium tabular-nums", late && "text-warn")}>
                      {p.neededPerMonth !== null ? formatMoney(p.neededPerMonth, g.currency) : finish ? formatDate(finish, "LLL yyyy") : "–"}
                    </dd>
                  </div>
                </dl>
                {!g.completedAt && late ? (
                  <p className="relative mt-3 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
                    At {formatMoney(g.monthlyContribution!, g.currency)} a month you&apos;ll get there around {formatDate(finish!, "LLL yyyy")}. Save {formatMoney(p.neededPerMonth ?? 0, g.currency)} a month to make {formatDate(g.targetDate!, "LLL yyyy")}.
                  </p>
                ) : null}
                {g.notes ? <p className="relative mt-3 line-clamp-2 text-sm text-muted">{g.notes}</p> : null}
                <div className="relative mt-auto flex flex-wrap items-center gap-1 pt-4">
                  {!archived && !g.completedAt ? <ContributeButton id={g.id} name={g.name} currency={g.currency} today={today} suggested={g.monthlyContribution ?? p.neededPerMonth} /> : null}
                  {g.goalId ? (
                    <Link href={`/goals/${g.goalId}`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-accent hover:bg-surface-2">
                      <Network size={12} aria-hidden /> In Goals
                    </Link>
                  ) : null}
                  <span className="ml-auto flex items-center">
                  <SavingsGoalButton
                    currency={cur}
                    v={{ id: g.id, name: g.name, emoji: g.emoji, color: g.color, currency: g.currency, targetAmount: g.targetAmount, savedAmount: g.savedAmount, targetDate: g.targetDate, monthlyContribution: g.monthlyContribution, priority: g.priority, notes: g.notes, linked: Boolean(g.goalId) }}
                  />
                  <SavingsGoalMenu id={g.id} name={g.name} archived={archived} />
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState title={archived ? "Nothing archived" : "What are you saving for?"} action={archived ? undefined : <SavingsGoalButton currency={cur} label="Create your first savings goal" />}>
          {archived ? null : "An emergency fund, a new laptop, starting a business, a trip or paying off debt. Set a target and a date, and GoalFlow works out the monthly amount."}
        </EmptyState>
      )}
      {!archived ? (
        <p className="text-center text-sm">
          <Link href="/lifestyle/money/goals?archived=1" className="text-muted hover:underline">
            Archived goals
          </Link>
        </p>
      ) : null}
    </div>
  );
}
