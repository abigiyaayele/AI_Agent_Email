import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Gauge, PiggyBank, Scale } from "lucide-react";
import { Card, CardHeader, EmptyState, LinkButton, Stat, cn } from "@/components/ui";
import { AddTransactionButton, ContributeButton, type CategoryOpt } from "@/components/money/money-client";
import { Amount, BillLine, BudgetBar, Ring, TxnLine } from "@/components/money/money-bits";
import { CashflowChart, DailySpendChart, SpendingDonut } from "@/components/money/charts";
import { MoneyHeader } from "@/components/money/money-tabs";
import { formatMoney, round2 } from "@/lib/domain/money";
import { formatDate, todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { moneyOverview } from "@/server/services/money";

export const metadata = { title: "Money & Budgeting" };

export default async function MoneyPage() {
  const { user, prefs } = await requireAuth();
  const today = todayIn(prefs.timezone);
  const o = await moneyOverview(user.id, today);
  const cur = o.settings.currency;
  const cats: CategoryOpt[] = o.categories.filter((c) => !c.archivedAt).map((c) => ({ id: c.id, name: c.name, kind: c.kind, emoji: c.emoji, color: c.color, bucket: c.bucket }));
  const catById = new Map(o.categories.map((c) => [c.id, c]));
  const unconverted = Object.entries(o.totals.unconverted).filter(([, v]) => v !== 0);
  const budgetTotal = o.budget.planned || null;
  let running = 0;
  const daysInMonth = new Date(Date.UTC(Number(o.month.slice(0, 4)), Number(o.month.slice(5, 7)), 0)).getUTCDate();
  const daily = o.daily.map((d, i) => {
    running = round2(running + d.expense);
    return { label: d.label, total: running, pace: budgetTotal ? round2((budgetTotal * (i + 1)) / daysInMonth) : undefined };
  });
  const top = o.spending.slice(0, 5);
  const otherTotal = round2(o.spending.slice(5).reduce((n, r) => n + r.total, 0));
  const donut = [
    ...top.map((r) => ({ name: r.category?.name ?? "Uncategorised", value: r.total, color: r.category?.color ?? "slate" })),
    ...(otherTotal > 0 ? [{ name: "Everything else", value: otherTotal, color: "slate" }] : []),
  ];
  const biggest = o.spending.find((r) => r.category?.bucket !== "savings");
  const watch = o.budget.lines.filter((l) => l.limit).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0)).slice(0, 5);

  return (
    <div className="space-y-5">
      <MoneyHeader
        title="Money & Budgeting"
        subtitle={formatDate(today, "LLLL yyyy")}
        actions={
          <>
            <AddTransactionButton categories={cats} currency={cur} today={today} kind="income" label="Income" variant="secondary" />
            <AddTransactionButton categories={cats} currency={cur} today={today} label="Expense" />
          </>
        }
      />

      {!o.hasData ? (
        <section className="hero-wash rounded-2xl border border-border p-5 sm:p-6">
          <h2 className="text-lg font-semibold">Let&apos;s see where your money goes 🌱</h2>
          <p className="mt-1 max-w-2xl text-sm text-fg/80">Three small steps and this page fills in with your balance, budgets, bills and savings.</p>
          <ol className="mt-4 grid gap-3 sm:grid-cols-3">
            {[
              { n: 1, t: "Set your income and currency", d: "Pick ETB, USD or another main currency and a 50/30/20 plan.", href: "/lifestyle/money/settings", cta: "Open settings" },
              { n: 2, t: "Add a bill", d: "Rent, internet, electricity: get a reminder before each is due.", href: "/lifestyle/money/bills", cta: "Add a bill" },
              { n: 3, t: "Start a savings goal", d: "A laptop, an emergency fund or a trip, tracked in your goals too.", href: "/lifestyle/money/goals", cta: "New savings goal" },
            ].map((s) => (
              <li key={s.n} className="lift rounded-xl bg-surface/80 p-4 shadow-sm">
                <span className="inline-flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-accent-fg">{s.n}</span>
                <p className="mt-2 font-medium">{s.t}</p>
                <p className="mt-0.5 text-sm text-muted">{s.d}</p>
                <Link href={s.href} className="mt-2 inline-block text-sm font-medium text-accent hover:underline">
                  {s.cta} →
                </Link>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat tone="green" icon={<ArrowDownLeft size={18} />} label="Income this month" value={formatMoney(o.totals.income, cur, { compact: true })} hint={o.settings.monthlyIncome ? `expected ${formatMoney(o.settings.monthlyIncome, cur, { compact: true })}` : "set your income in Settings"} />
        <Stat tone="coral" icon={<ArrowUpRight size={18} />} label="Spent this month" value={formatMoney(o.totals.expense, cur, { compact: true })} hint={biggest ? `most on ${biggest.category?.name ?? "uncategorised"}` : "nothing yet"} />
        <Stat tone={o.totals.net >= 0 ? "teal" : "coral"} icon={<Scale size={18} />} label="Remaining balance" value={formatMoney(o.totals.net, cur, { compact: true })} hint={o.totals.net >= 0 ? "income minus spending" : "spending is above income"} />
        <Stat tone="violet" icon={<PiggyBank size={18} />} label="Total savings" value={formatMoney(o.savingsTotal, cur, { compact: true })} hint={o.savingsTarget ? `${Math.round((o.savingsTotal / o.savingsTarget) * 100)}% of ${formatMoney(o.savingsTarget, cur, { compact: true })}` : "no savings goals yet"} />
        <Stat tone={o.budget.utilization !== null && o.budget.utilization > 100 ? "coral" : "sun"} icon={<Gauge size={18} />} label="Budget used" value={o.budget.utilization === null ? "–" : `${o.budget.utilization}%`} hint={budgetTotal ? `${formatMoney(o.budget.spentBudgeted, cur, { compact: true })} of ${formatMoney(budgetTotal, cur, { compact: true })}` : "no category limits yet"} />
      </div>
      {unconverted.length ? (
        <p className="rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          Not in the totals: {unconverted.map(([c, v]) => formatMoney(v, c, { sign: true })).join(", ")}.{" "}
          <Link href="/lifestyle/money/settings" className="font-medium underline">
            Add an exchange rate
          </Link>{" "}
          to include them.
        </p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="Spending trend" subtitle="Income and spending over the last six months." />
          <CashflowChart data={o.trend} currency={cur} />
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Where your money goes" subtitle="This month, by category." action={<LinkButton size="sm" variant="ghost" href="/lifestyle/money/transactions?view=month">Details</LinkButton>} />
          {donut.length ? (
            <>
              <SpendingDonut data={donut} currency={cur} />
              <ul className="mt-3 space-y-1.5">
                {top.map((r) => (
                  <li key={r.categoryId ?? "none"} className="flex items-center gap-2 text-sm">
                    <span className={cn("goal-fill size-2.5 shrink-0 rounded-full", `pop-${r.category?.color ?? "slate"}`)} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">
                      {r.category?.emoji} {r.category?.name ?? "Uncategorised"}
                    </span>
                    <span className="text-muted tabular-nums">{o.totals.expense ? Math.round((r.total / o.totals.expense) * 100) : 0}%</span>
                    <span className="w-24 text-right font-medium tabular-nums">{formatMoney(r.total, cur, { compact: true })}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <EmptyState title="No spending this month">Add an expense to see where your money goes.</EmptyState>
          )}
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="Spending this month" subtitle={budgetTotal ? `Running total against an even pace to your ${formatMoney(budgetTotal, cur)} budget.` : "Running total, day by day."} />
          <DailySpendChart data={daily} currency={cur} budget={budgetTotal} />
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Budgets to watch" action={<LinkButton size="sm" variant="ghost" href="/lifestyle/money/budget">Budget</LinkButton>} />
          {watch.length ? (
            <ul className="space-y-3">
              {watch.map((l) => (
                <li key={l.category.id}>
                  <div className="mb-1 flex items-center gap-2 text-sm">
                    <span aria-hidden>{l.category.emoji}</span>
                    <span className="min-w-0 flex-1 truncate font-medium">{l.category.name}</span>
                    <span className={cn("tabular-nums", l.state === "over" ? "font-medium text-danger" : "text-muted")}>
                      {formatMoney(l.spent, cur, { compact: true })} / {formatMoney(l.available ?? 0, cur, { compact: true })}
                    </span>
                  </div>
                  <BudgetBar spent={l.spent} limit={l.available} state={l.state} label={`${l.category.name}: ${l.pct}% of budget used`} />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="No limits set" action={<LinkButton size="sm" href="/lifestyle/money/budget">Plan your budget</LinkButton>}>
              Set monthly limits per category and GoalFlow warns you at 80% and when you go over.
            </EmptyState>
          )}
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Recent transactions" action={<LinkButton size="sm" variant="ghost" href="/lifestyle/money/transactions">All</LinkButton>} />
          {o.recent.length ? (
            <ul className="divide-y divide-border">
              {o.recent.map((t) => (
                <TxnLine key={t.id} t={t} category={t.categoryId ? (catById.get(t.categoryId) ?? null) : null} />
              ))}
            </ul>
          ) : (
            <EmptyState title="Nothing recorded yet">Your latest income and expenses will show here.</EmptyState>
          )}
        </Card>
        <Card>
          <CardHeader title="Upcoming bills" subtitle="Due in the next 30 days." action={<LinkButton size="sm" variant="ghost" href="/lifestyle/money/bills">Bills</LinkButton>} />
          {o.bills.length ? (
            <ul className="divide-y divide-border">
              {o.bills.slice(0, 6).map(({ bill }) => (
                <BillLine key={bill.id} b={bill} today={today} />
              ))}
            </ul>
          ) : (
            <EmptyState title="No bills due soon" action={<LinkButton size="sm" href="/lifestyle/money/bills">Add a recurring bill</LinkButton>} />
          )}
        </Card>
      </div>

      <Card>
        <CardHeader title="Savings & financial goals" subtitle="Progress toward what you're saving for." action={<LinkButton size="sm" variant="ghost" href="/lifestyle/money/goals">All goals</LinkButton>} />
        {o.goals.length ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {o.goals.slice(0, 6).map(({ goal: g, pct, left, neededPerMonth }) => (
              <div key={g.id} className={cn("lift relative overflow-hidden rounded-xl border border-border p-4", `pop-${g.color}`)}>
                <span className="goal-fill absolute inset-x-0 top-0 h-1 opacity-80" aria-hidden />
                <div className="flex items-center gap-3">
                  <Ring pct={pct} color={g.color}>
                    {g.emoji}
                  </Ring>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{g.name}</p>
                    <p className="text-sm tabular-nums">
                      <Amount value={g.savedAmount} currency={g.currency} /> <span className="text-muted">of {formatMoney(g.targetAmount, g.currency)}</span>
                    </p>
                    <p className="text-xs text-muted">
                      {Math.round(pct)}% · {left ? `${formatMoney(left, g.currency, { compact: true })} to go` : "reached 🎉"}
                      {neededPerMonth ? ` · ${formatMoney(neededPerMonth, g.currency, { compact: true })}/month` : ""}
                    </p>
                  </div>
                </div>
                {left ? (
                  <div className="mt-3 flex justify-end">
                    <ContributeButton id={g.id} name={g.name} currency={g.currency} today={today} suggested={g.monthlyContribution} />
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="No savings goals yet" action={<LinkButton size="sm" variant="primary" href="/lifestyle/money/goals">Start saving for something</LinkButton>}>
            A laptop, an emergency fund, a business or a trip. Each one can join your Goal Hierarchy.
          </EmptyState>
        )}
      </Card>
    </div>
  );
}
