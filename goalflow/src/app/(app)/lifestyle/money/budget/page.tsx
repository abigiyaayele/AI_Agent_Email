import Link from "next/link";
import { Card, CardHeader, EmptyState, LinkButton, cn } from "@/components/ui";
import { ApplyMethodButton, BudgetLimitInput } from "@/components/money/money-client";
import { BudgetBar, BudgetStateBadge } from "@/components/money/money-bits";
import { MoneyHeader } from "@/components/money/money-tabs";
import { BUDGET_BUCKETS, BUDGET_BUCKET_LABEL, BUDGET_METHOD_LABEL } from "@/lib/constants";
import { addMonths, formatMoney, monthStart } from "@/lib/domain/money";
import { formatDate, todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { budgetOverview } from "@/server/services/money";

export const metadata = { title: "Budget" };

const BUCKET_TONE = { needs: "sky", wants: "pink", savings: "green" } as const;

export default async function BudgetPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { user, prefs } = await requireAuth();
  const sp = await searchParams;
  const today = todayIn(prefs.timezone);
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? `${sp.month}-01` : monthStart(today);
  const b = await budgetOverview(user.id, month);
  const cur = b.settings.currency;
  const income = b.settings.monthlyIncome;
  const limited = b.lines.filter((l) => l.limit);
  const unplanned = income ? income - b.planned : null;
  const monthHref = (m: string) => `/lifestyle/money/budget?month=${m.slice(0, 7)}`;

  return (
    <div className="space-y-5">
      <MoneyHeader
        title="Budget"
        subtitle={`${BUDGET_METHOD_LABEL[b.settings.method]} plan${b.settings.carryOver ? " · unused budget carries over" : ""}`}
        actions={
          <div className="flex items-center gap-1">
            <LinkButton size="sm" variant="ghost" href={monthHref(addMonths(month, -1))} aria-label="Previous month">
              ←
            </LinkButton>
            <span className="min-w-28 text-center text-sm font-medium">{formatDate(month, "LLLL yyyy")}</span>
            <LinkButton size="sm" variant="ghost" href={monthHref(addMonths(month, 1))} aria-label="Next month">
              →
            </LinkButton>
          </div>
        }
      />

      <section className="hero-wash rounded-2xl border border-border p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-sm text-fg/70">Monthly income</p>
            <p className="text-2xl font-bold tabular-nums">{income ? formatMoney(income, cur) : "Not set"}</p>
            {unplanned !== null ? (
              <p className={cn("mt-1 text-sm", unplanned < 0 ? "font-medium text-danger" : "text-fg/70")}>
                {unplanned >= 0 ? `${formatMoney(unplanned, cur)} not given a job yet` : `Planned ${formatMoney(-unplanned, cur)} more than you earn`}
              </p>
            ) : (
              <Link href="/lifestyle/money/settings" className="mt-1 inline-block text-sm font-medium text-accent hover:underline">
                Set your income and budget method →
              </Link>
            )}
          </div>
          <div className="text-right">
            <p className="text-sm text-fg/70">Planned vs spent</p>
            <p className="text-2xl font-bold tabular-nums">
              {formatMoney(b.spentBudgeted, cur, { compact: true })} <span className="text-base font-medium text-fg/60">/ {formatMoney(b.planned, cur, { compact: true })}</span>
            </p>
            {b.utilization !== null ? <p className="mt-1 text-sm text-fg/70">{b.utilization}% of the plan used</p> : null}
          </div>
        </div>
        {b.buckets.some((x) => x.target) ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {b.buckets.map((x) => (
              <div key={x.bucket} className={cn("rounded-xl bg-surface/80 p-3 shadow-sm", `pop-${BUCKET_TONE[x.bucket]}`)}>
                <div className="flex items-baseline justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-sm font-semibold">
                    <span className="goal-fill size-2 rounded-full" aria-hidden />
                    {BUDGET_BUCKET_LABEL[x.bucket]}
                  </p>
                  <p className="text-xs text-muted tabular-nums">target {formatMoney(x.target ?? 0, cur, { compact: true })}</p>
                </div>
                <p className="mt-1 text-lg font-semibold tabular-nums">{formatMoney(x.spent, cur, { compact: true })}</p>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <div className="goal-fill h-full rounded-full" style={{ width: `${x.target ? Math.min(100, (x.spent / x.target) * 100) : 0}%` }} />
                </div>
                <p className="mt-1 text-xs text-muted">limits add up to {formatMoney(x.planned, cur, { compact: true })}</p>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <Card>
        <CardHeader
          title="Category limits"
          subtitle="Type a monthly limit and press Enter. A limit stays for later months until you change it. You'll get an alert at 80% and when a category goes over."
          action={<ApplyMethodButton month={month} disabled={!income || b.settings.method === "none"} />}
        />
        {b.lines.length ? (
          <div className="space-y-5">
            {BUDGET_BUCKETS.map((bucket) => {
              const lines = b.lines.filter((l) => l.category.bucket === bucket);
              if (!lines.length) return null;
              return (
                <section key={bucket}>
                  <h3 className={cn("mb-1 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted uppercase", `pop-${BUCKET_TONE[bucket]}`)}>
                    <span className="goal-fill size-2 rounded-full" aria-hidden />
                    {BUDGET_BUCKET_LABEL[bucket]}
                  </h3>
                  <ul className="divide-y divide-border">
                    {lines.map((l) => (
                      <li key={l.category.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                        <span className={cn("goal-tint inline-flex size-9 shrink-0 items-center justify-center rounded-xl", `pop-${l.category.color}`)} aria-hidden>
                          {l.category.emoji}
                        </span>
                        <div className="min-w-0 flex-1 basis-48">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link href={`/lifestyle/money/transactions?view=month&date=${month}&category=${l.category.id}`} className="font-medium hover:underline">
                              {l.category.name}
                            </Link>
                            <BudgetStateBadge state={l.state} />
                          </div>
                          {l.limit ? (
                            <>
                              <div className="mt-1.5">
                                <BudgetBar spent={l.spent} limit={l.available} state={l.state} label={`${l.category.name}: ${l.pct}% used`} />
                              </div>
                              <p className="mt-1 text-xs text-muted tabular-nums">
                                {formatMoney(l.spent, cur)} spent · {l.left! >= 0 ? `${formatMoney(l.left!, cur)} left` : `${formatMoney(-l.left!, cur)} over`}
                                {l.carried ? ` · includes ${formatMoney(l.carried, cur)} carried over` : ""}
                              </p>
                            </>
                          ) : (
                            <p className="mt-0.5 text-xs text-muted tabular-nums">{l.spent ? `${formatMoney(l.spent, cur)} spent, no limit` : "No limit"}</p>
                          )}
                        </div>
                        <BudgetLimitInput key={`${l.category.id}-${month}-${l.limit}`} categoryId={l.category.id} month={month} value={l.limit} currency={cur} label={l.category.name} />
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        ) : (
          <EmptyState title="No expense categories">Add categories in Settings.</EmptyState>
        )}
        {b.uncategorized ? <p className="mt-3 text-xs text-muted">{formatMoney(b.uncategorized, cur)} this month has no category and isn&apos;t counted in any limit.</p> : null}
      </Card>

      {limited.length ? (
        <Card>
          <CardHeader title="Planned vs actual" subtitle="Each category's plan for the month next to what was spent." />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[28rem] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th className="py-1.5 font-medium">Category</th>
                  <th className="py-1.5 text-right font-medium">Planned</th>
                  <th className="py-1.5 text-right font-medium">Actual</th>
                  <th className="py-1.5 text-right font-medium">Difference</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {limited.map((l) => (
                  <tr key={l.category.id}>
                    <td className="py-2">
                      {l.category.emoji} {l.category.name}
                    </td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(l.available ?? 0, cur)}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(l.spent, cur)}</td>
                    <td className={cn("py-2 text-right font-medium tabular-nums", (l.left ?? 0) < 0 ? "text-danger" : "text-ok")}>{formatMoney(l.left ?? 0, cur, { sign: true })}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-border font-semibold">
                  <td className="py-2">Total</td>
                  <td className="py-2 text-right tabular-nums">{formatMoney(b.planned, cur)}</td>
                  <td className="py-2 text-right tabular-nums">{formatMoney(b.spentBudgeted, cur)}</td>
                  <td className={cn("py-2 text-right tabular-nums", b.planned - b.spentBudgeted < 0 ? "text-danger" : "text-ok")}>{formatMoney(b.planned - b.spentBudgeted, cur, { sign: true })}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
