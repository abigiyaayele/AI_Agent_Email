import Link from "next/link";
import { House, Plane, Wallet } from "lucide-react";
import { Card, CardHeader } from "@/components/ui";
import { PersonDot } from "@/components/household/person-dot";
import type { HabitColor } from "@/lib/constants";
import { formatMoney } from "@/lib/domain/money";
import type { lifestyleSummary } from "@/server/services/lifestyle";

type Summary = Awaited<ReturnType<typeof lifestyleSummary>>;

/** Money, household and travel progress for a period. Renders nothing when Lifestyle isn't used. */
export function LifestyleProgress({ s, title = "Lifestyle", compact }: { s: Summary; title?: string; compact?: boolean }) {
  if (s.empty) return null;
  return (
    <Card>
      <CardHeader title={title} subtitle="Money, household and travel in this period." />
      <div className={compact ? "space-y-4" : "grid gap-4 md:grid-cols-3"}>
        {s.money ? (
          <section aria-label="Money" className="space-y-1.5 text-sm">
            <h3 className="pop-teal flex items-center gap-1.5 font-medium">
              <span className="goal-tint goal-ink inline-flex size-6 items-center justify-center rounded-md" aria-hidden>
                <Wallet size={13} />
              </span>
              <Link href="/lifestyle/money" className="hover:underline">
                Money
              </Link>
            </h3>
            <Row label="Income" value={formatMoney(s.money.income, s.money.currency)} />
            <Row label="Spent" value={formatMoney(s.money.expense, s.money.currency)} />
            <Row label="Left over" value={formatMoney(s.money.net, s.money.currency, { sign: true })} tone={s.money.net < 0 ? "text-danger" : "text-ok"} />
            {s.money.saved ? <Row label="Put into savings" value={formatMoney(s.money.saved, s.money.currency)} /> : null}
            {s.money.savingsRate !== null ? <Row label="Savings rate" value={`${s.money.savingsRate}%`} /> : null}
            {s.money.top.length ? (
              <p className="pt-1 text-xs text-muted">
                Most spent on {s.money.top.map((t) => `${t.emoji} ${t.name} (${formatMoney(t.total, s.money!.currency, { compact: true })})`).join(", ")}.
              </p>
            ) : null}
          </section>
        ) : null}
        {s.household ? (
          <section aria-label="Household" className="space-y-1.5 text-sm">
            <h3 className="pop-sky flex items-center gap-1.5 font-medium">
              <span className="goal-tint goal-ink inline-flex size-6 items-center justify-center rounded-md" aria-hidden>
                <House size={13} />
              </span>
              <Link href="/lifestyle/household/chores" className="hover:underline">
                Household
              </Link>
            </h3>
            <Row label="Chores done" value={`${s.household.done}${s.household.skipped ? ` · ${s.household.skipped} skipped` : ""}`} />
            <Row label="Done by you" value={String(s.household.mine)} />
            {s.household.minutes ? <Row label="Time on chores" value={`${Math.round(s.household.minutes / 6) / 10} h`} /> : null}
            {s.household.overdue !== null ? <Row label="Overdue now" value={String(s.household.overdue)} tone={s.household.overdue ? "text-danger" : undefined} /> : null}
            {s.household.people.length > 1 ? (
              <ul className="flex flex-wrap gap-2 pt-1 text-xs text-muted" aria-label="Chores done by each person">
                {s.household.people.map((p) => (
                  <li key={p.name} className="inline-flex items-center gap-1">
                    <PersonDot p={{ name: p.name, color: p.color as HabitColor }} size="sm" /> {p.name} {p.done}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}
        {s.travel ? (
          <section aria-label="Travel" className="space-y-1.5 text-sm">
            <h3 className="pop-indigo flex items-center gap-1.5 font-medium">
              <span className="goal-tint goal-ink inline-flex size-6 items-center justify-center rounded-md" aria-hidden>
                <Plane size={13} />
              </span>
              <Link href="/lifestyle/travel/trips" className="hover:underline">
                Travel
              </Link>
            </h3>
            <Row label="Days away" value={String(s.travel.daysAway)} />
            {s.travel.spent ? <Row label="Your trip spending" value={formatMoney(s.travel.spent, s.travel.currency)} /> : null}
            <ul className="space-y-0.5 pt-1">
              {s.travel.trips.map((t) => (
                <li key={t.id} className="truncate text-xs">
                  <Link href={`/lifestyle/travel/trips/${t.id}`} className="hover:underline">
                    <span aria-hidden>{t.emoji}</span> {t.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Card>
  );
}

function Row({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <p className="flex justify-between gap-2">
      <span className="text-muted">{label}</span>
      <span className={`tabular-nums ${tone ?? ""}`}>{value}</span>
    </p>
  );
}
