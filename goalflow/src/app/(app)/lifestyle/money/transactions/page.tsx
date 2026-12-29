import Link from "next/link";
import { Card, CardHeader, EmptyState, Input, LinkButton, Select, Stat, buttonClass, cn } from "@/components/ui";
import { AddTransactionButton, TransactionActions, type CategoryOpt } from "@/components/money/money-client";
import { TxnLine } from "@/components/money/money-bits";
import { MoneyHeader } from "@/components/money/money-tabs";
import { byCategory, formatMoney, shiftView, totals, viewRange, type MoneyView } from "@/lib/domain/money";
import { formatDate, todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { listCategories, listTransactions, moneySetup } from "@/server/services/money";

export const metadata = { title: "Transactions" };

const VIEWS: { v: MoneyView; label: string }[] = [
  { v: "day", label: "Day" },
  { v: "week", label: "Week" },
  { v: "month", label: "Month" },
  { v: "year", label: "Year" },
];

type SP = { view?: string; date?: string; category?: string; kind?: string; q?: string; from?: string; to?: string };

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { user, prefs } = await requireAuth();
  const sp = await searchParams;
  const today = todayIn(prefs.timezone);
  const isDate = (v?: string) => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
  const custom = isDate(sp.from) && isDate(sp.to);
  const view: MoneyView = (["day", "week", "month", "year"] as const).find((v) => v === sp.view) ?? "month";
  const anchor = isDate(sp.date) ? sp.date! : today;
  const range = custom ? { from: sp.from!, to: sp.to!, label: `${formatDate(sp.from!)} – ${formatDate(sp.to!)}` } : viewRange(view, anchor, prefs.weekStartsOn);
  const kind = sp.kind === "income" || sp.kind === "expense" ? sp.kind : null;
  const q = sp.q?.trim().slice(0, 80) || null;
  const settings = await moneySetup(user.id);
  const [cats, txns] = await Promise.all([listCategories(user.id, { archived: true }), listTransactions(user.id, { from: range.from, to: range.to, categoryId: sp.category || null, kind, q })]);
  const cur = settings.currency;
  const catById = new Map(cats.map((c) => [c.id, c]));
  const opts: CategoryOpt[] = cats.filter((c) => !c.archivedAt).map((c) => ({ id: c.id, name: c.name, kind: c.kind, emoji: c.emoji, color: c.color, bucket: c.bucket }));
  const t = totals(txns, cur, settings.rates);
  const where = byCategory(txns, cur, settings.rates);
  const maxCat = where[0]?.total ?? 0;
  const href = (p: Partial<SP>) => {
    const u = new URLSearchParams();
    const merged = { view, date: anchor, category: sp.category, kind: sp.kind, q: sp.q, ...p };
    for (const [k, v] of Object.entries(merged)) if (v) u.set(k, v);
    return `/lifestyle/money/transactions?${u}`;
  };
  // Group by date for the list.
  const byDate = new Map<string, typeof txns>();
  for (const x of txns) byDate.set(x.date, [...(byDate.get(x.date) ?? []), x]);

  return (
    <div className="space-y-5">
      <MoneyHeader
        title="Transactions"
        subtitle="Every income and expense, by day, week, month or year."
        actions={
          <>
            <AddTransactionButton categories={opts} currency={cur} today={today} kind="income" label="Income" variant="secondary" />
            <AddTransactionButton categories={opts} currency={cur} today={today} label="Expense" />
          </>
        }
      />

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex rounded-lg bg-surface-2 p-0.5" role="group" aria-label="Period">
            {VIEWS.map(({ v, label }) => (
              <Link key={v} href={href({ view: v, from: undefined, to: undefined })} aria-current={!custom && view === v ? "page" : undefined} className={cn("rounded-md px-3 py-1 text-sm", !custom && view === v ? "bg-surface font-medium shadow-sm" : "text-muted hover:text-fg")}>
                {label}
              </Link>
            ))}
          </div>
          {!custom ? (
            <div className="flex items-center gap-1">
              <LinkButton size="sm" variant="ghost" href={href({ date: shiftView(view, anchor, -1) })} aria-label="Previous period">
                ←
              </LinkButton>
              <span className="min-w-40 text-center text-sm font-medium">{range.label}</span>
              <LinkButton size="sm" variant="ghost" href={href({ date: shiftView(view, anchor, 1) })} aria-label="Next period">
                →
              </LinkButton>
            </div>
          ) : (
            <span className="text-sm font-medium">{range.label}</span>
          )}
        </div>
        <form className="grid gap-2 sm:grid-cols-[1fr_10rem_10rem_9rem_9rem_auto]" action="/lifestyle/money/transactions" aria-label="Filter transactions">
          <input type="hidden" name="view" value={view} />
          <input type="hidden" name="date" value={anchor} />
          <Input name="q" defaultValue={sp.q ?? ""} placeholder="Search title or note" aria-label="Search" />
          <Select name="category" defaultValue={sp.category ?? ""} aria-label="Category">
            <option value="">All categories</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.emoji} {c.name}
              </option>
            ))}
            <option value="none">No category</option>
          </Select>
          <Select name="kind" defaultValue={sp.kind ?? ""} aria-label="Type">
            <option value="">Income and expenses</option>
            <option value="expense">Expenses</option>
            <option value="income">Income</option>
          </Select>
          <Input type="date" name="from" defaultValue={sp.from ?? ""} aria-label="From date" />
          <Input type="date" name="to" defaultValue={sp.to ?? ""} aria-label="To date" />
          <button className={buttonClass("secondary")} type="submit">
            Filter
          </button>
        </form>
      </Card>

      <div className="grid grid-cols-3 gap-3">
        <Stat tone="green" label="Income" value={formatMoney(t.income, cur, { compact: true })} />
        <Stat tone="coral" label="Spent" value={formatMoney(t.expense, cur, { compact: true })} />
        <Stat tone={t.net >= 0 ? "teal" : "coral"} label="Balance" value={formatMoney(t.net, cur, { compact: true, sign: true })} />
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title={`${txns.length} transaction${txns.length === 1 ? "" : "s"}`} subtitle={range.label} />
          {txns.length ? (
            <div className="space-y-4">
              {[...byDate.entries()].map(([date, list]) => (
                <section key={date}>
                  <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">{formatDate(date, "cccc d LLLL")}</h3>
                  <ul className="divide-y divide-border">
                    {list.map((x) => (
                      <TxnLine
                        key={x.id}
                        t={x}
                        category={x.categoryId ? (catById.get(x.categoryId) ?? null) : null}
                        actions={
                          <TransactionActions
                            v={{ id: x.id, kind: x.kind, amount: x.amount, currency: x.currency, categoryId: x.categoryId, date: x.date, title: x.title, note: x.note, paymentMethod: x.paymentMethod }}
                            categories={opts}
                            locked={x.savingsGoalId ? "It will also be taken off its savings goal." : x.billId ? "The bill stays marked as paid." : undefined}
                          />
                        }
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          ) : (
            <EmptyState title={q || sp.category || kind ? "Nothing matches these filters" : "Nothing recorded in this period"}>
              {q || sp.category || kind ? <Link href={href({ category: undefined, kind: undefined, q: undefined })} className="text-accent hover:underline">Clear filters</Link> : "Add an income or an expense to get started."}
            </EmptyState>
          )}
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Where most of it went" subtitle="Spending by category in this period." />
          {where.length ? (
            <ul className="space-y-3">
              {where.map((r) => {
                const c = r.categoryId ? catById.get(r.categoryId) : null;
                return (
                  <li key={r.categoryId ?? "none"}>
                    <Link href={href({ category: r.categoryId ?? "none" })} className="group block">
                      <div className="mb-1 flex items-center gap-2 text-sm">
                        <span aria-hidden>{c?.emoji ?? "❔"}</span>
                        <span className="min-w-0 flex-1 truncate group-hover:underline">{c?.name ?? "No category"}</span>
                        <span className="text-xs text-muted tabular-nums">{t.expense ? Math.round((r.total / t.expense) * 100) : 0}%</span>
                        <span className="w-24 text-right font-medium tabular-nums">{formatMoney(r.total, cur, { compact: true })}</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                        <div className={cn("goal-fill h-full rounded-full", `pop-${c?.color ?? "slate"}`)} style={{ width: `${maxCat ? (r.total / maxCat) * 100 : 0}%` }} />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted">No spending in this period.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
