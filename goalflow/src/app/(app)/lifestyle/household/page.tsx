import Link from "next/link";
import { AlarmClock, CalendarCheck, CheckCheck, PackageOpen, Wallet } from "lucide-react";
import { Card, CardHeader, EmptyState, LinkButton, Stat, cn } from "@/components/ui";
import { ChoreButton, ChoreCheck, ChoreMenu, PersonDot, PresetChoresButton, RestockButton, SetupHousehold } from "@/components/household/household-client";
import { ChoreLine, HouseholdHeader, peopleOf } from "@/components/household/household-bits";
import { CHORE_CATEGORY_LABEL, HOUSEHOLD_AREAS, HOUSEHOLD_AREA_LABEL } from "@/lib/constants";
import { formatMoney } from "@/lib/domain/money";
import { addDays, formatDate, todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { householdOverview } from "@/server/services/household";
import { moneySetup } from "@/server/services/money";

export const metadata = { title: "Household" };

function Ring({ done, expected, label, tone }: { done: number; expected: number; label: string; tone: string }) {
  const pct = expected ? Math.min(100, (done / expected) * 100) : 0;
  const r = 30;
  const c = 2 * Math.PI * r;
  return (
    <div className={cn("flex items-center gap-3", `pop-${tone}`)}>
      <span className="relative inline-flex size-20 shrink-0 items-center justify-center">
        <svg viewBox="0 0 72 72" className="absolute inset-0 -rotate-90" aria-hidden>
          <circle cx="36" cy="36" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="8" />
          <circle cx="36" cy="36" r={r} fill="none" className="goal-stroke" strokeWidth="8" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
        </svg>
        <span className="relative text-lg font-bold tabular-nums">{Math.round(pct)}%</span>
      </span>
      <div>
        <p className="font-medium">{label}</p>
        <p className="text-sm text-muted tabular-nums">
          {done} of {expected} chores done
        </p>
      </div>
    </div>
  );
}

export default async function HouseholdPage() {
  const { user, prefs } = await requireAuth();
  const today = todayIn(prefs.timezone);
  const o = await householdOverview(user.id, today);

  if (!o) {
    const settings = await moneySetup(user.id);
    return (
      <div className="space-y-5">
        <HouseholdHeader title="Household" subtitle="Chores, shopping, supplies and spending for your home." />
        <section className="hero-wash rounded-2xl border border-border p-5 sm:p-6">
          <h2 className="text-lg font-semibold">Set up your home 🏡</h2>
          <p className="mt-1 max-w-2xl text-sm text-fg/80">
            Plan chores on any schedule you like, keep shopping lists that refill themselves, know when supplies run low, and see where household money goes. Invite your partner, family or roommates once it&apos;s set up.
          </p>
          <div className="mt-4 max-w-2xl rounded-xl bg-surface/85 p-4 shadow-sm">
            <SetupHousehold currency={settings.currency} />
          </div>
        </section>
      </div>
    );
  }

  const people = peopleOf(o.ctx);
  const cur = o.ctx.household.currency;
  const h = o.ctx.household;
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(o.weekStart, i));
  const anyChores = o.today.length + o.overdue.length + o.upcoming.length > 0;

  return (
    <div className="space-y-5">
      <HouseholdHeader
        title={h.name}
        subtitle={
          <span className="inline-flex items-center gap-1.5">
            <span className="flex -space-x-1.5">
              {people.slice(0, 6).map((p) => (
                <PersonDot key={p.id} p={p} size="sm" />
              ))}
            </span>
            {people.length} {people.length === 1 ? "person" : "people"} · {formatDate(today, "cccc d LLLL")}
          </span>
        }
        actions={<ChoreButton people={people} today={today} />}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="sky" icon={<CalendarCheck size={18} />} label="Today" value={o.today.length} hint={o.today.length ? "chores to do" : "nothing due"} />
        <Stat tone={o.overdue.length ? "coral" : "green"} icon={<AlarmClock size={18} />} label="Overdue" value={o.overdue.length} hint={o.overdue.length ? "catch up or skip" : "all caught up"} />
        <Stat tone="green" icon={<CheckCheck size={18} />} label="Done this week" value={o.week.done} hint={`of ${o.week.expected} due so far`} />
        <Stat tone="violet" icon={<Wallet size={18} />} label="Spent this month" value={formatMoney(o.spend.month, cur, { compact: true })} hint={h.budgetTotal ? `of ${formatMoney(h.budgetTotal, cur, { compact: true })} budget` : "on household shopping"} />
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <div className="space-y-5 lg:col-span-3">
          <Card>
            <CardHeader title="Today's household tasks" subtitle={o.overdue.length ? `${o.overdue.length} overdue from earlier` : "Tick them off as they're done."} action={<LinkButton size="sm" variant="ghost" href="/lifestyle/household/chores">All chores</LinkButton>} />
            {o.overdue.length + o.today.length ? (
              <ul className="divide-y divide-border">
                {[...o.overdue, ...o.today].map((c) => (
                  <ChoreLine key={c.id} c={c} today={today} people={people} check={<ChoreCheck id={c.id} title={c.title} />} actions={<ChoreMenu id={c.id} title={c.title} repeating={Boolean(c.repeatUnit)} />} />
                ))}
              </ul>
            ) : anyChores ? (
              <EmptyState title="Nothing due today 🎉">Enjoy the free time. Upcoming chores are on the right.</EmptyState>
            ) : (
              <EmptyState title="No chores yet" action={<PresetChoresButton existing={[]} />}>
                Start with common ones like dishes, laundry and cleaning, or add your own on any schedule.
              </EmptyState>
            )}
          </Card>

          <Card>
            <CardHeader title="Cleaning schedule this week" subtitle="Every chore due, day by day." />
            <div className="grid grid-cols-7 gap-1.5 overflow-x-auto">
              {weekDays.map((d) => {
                const items = o.schedule.filter((x) => x.date === d);
                return (
                  <div key={d} className={cn("min-w-0 rounded-lg p-1.5", d === today ? "bg-accent-soft" : "bg-surface-2/60")}>
                    <p className={cn("text-center text-xs font-medium", d === today ? "text-accent" : "text-muted")}>{formatDate(d, "ccc")}</p>
                    <p className="mb-1 text-center text-xs text-muted">{formatDate(d, "d")}</p>
                    <ul className="space-y-1">
                      {items.slice(0, 5).map(({ chore: c }) => {
                        const who = people.find((p) => p.id === c.assigneeId);
                        return (
                          <li key={c.id} title={`${c.title}${who ? ` · ${who.name}` : ""}`} className={cn("goal-tint truncate rounded px-1 py-0.5 text-[11px]", `pop-${who?.color ?? CHORE_CATEGORY_LABEL[c.category].tone}`)}>
                            <span aria-hidden>{CHORE_CATEGORY_LABEL[c.category].emoji}</span> {c.title}
                          </li>
                        );
                      })}
                      {items.length > 5 ? <li className="text-center text-[11px] text-muted">+{items.length - 5} more</li> : null}
                    </ul>
                  </div>
                );
              })}
            </div>
          </Card>

          <Card>
            <CardHeader title="Recently completed" />
            {o.completed.length ? (
              <ul className="space-y-2">
                {o.completed.map(({ log, chore }) => {
                  const who = people.find((p) => p.id === log.doneBy) ?? null;
                  return (
                    <li key={log.id} className="flex items-center gap-2 text-sm">
                      <PersonDot p={who} size="sm" />
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{who?.name ?? "Someone"}</span> {log.skipped ? "skipped" : "did"} {chore?.title ?? "a chore"}
                      </span>
                      <span className="text-xs text-muted">{formatDate(log.doneOn, "ccc d LLL")}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">Done chores show here, with who did them.</p>
            )}
          </Card>
        </div>

        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="Progress" />
            <div className="space-y-4">
              <Ring done={o.week.done} expected={o.week.expected} label="This week" tone="teal" />
              <Ring done={o.month.done} expected={o.month.expected} label="This month" tone="violet" />
            </div>
          </Card>
          <Card>
            <CardHeader title="Upcoming chores" subtitle="The next 7 days." />
            {o.upcoming.length ? (
              <ul className="space-y-2">
                {o.upcoming.map(({ chore: c, date }) => (
                  <li key={`${c.id}-${date}`} className="flex items-center gap-2 text-sm">
                    <span aria-hidden>{CHORE_CATEGORY_LABEL[c.category].emoji}</span>
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                    <span className="text-xs text-muted">{formatDate(date, "ccc d")}</span>
                    <PersonDot p={people.find((p) => p.id === c.assigneeId) ?? null} size="sm" />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Nothing coming up.</p>
            )}
          </Card>
          <Card>
            <CardHeader title="Shopping lists" action={<LinkButton size="sm" variant="ghost" href="/lifestyle/household/shopping">All lists</LinkButton>} />
            {o.lists.length ? (
              <ul className="space-y-3">
                {o.lists.map(({ list: l, totals: t }) => (
                  <li key={l.id}>
                    <Link href={`/lifestyle/household/shopping/${l.id}`} className="group block">
                      <div className="flex items-center gap-2 text-sm">
                        <span aria-hidden>{l.emoji}</span>
                        <span className="min-w-0 flex-1 truncate font-medium group-hover:underline">{l.name}</span>
                        <span className="text-xs text-muted">{l.shopOn ? formatDate(l.shopOn, "ccc d LLL") : ""}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                          <div className="pop-green goal-fill h-full rounded-full" style={{ width: `${t.pct}%` }} />
                        </div>
                        <span className="text-xs text-muted tabular-nums">
                          {t.bought}/{t.count} · ~{formatMoney(t.estimated, cur, { compact: true })}
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">No open lists. Make one on the Shopping tab.</p>
            )}
          </Card>
          <Card>
            <CardHeader title="Running low" subtitle={`${o.inventoryCount} items in your inventory`} action={o.low.length ? <RestockButton ids="low" label="Add all to list" /> : undefined} />
            {o.low.length ? (
              <ul className="space-y-1.5">
                {o.low.slice(0, 6).map(({ item, state }) => (
                  <li key={item.id} className="flex items-center gap-2 text-sm">
                    <PackageOpen size={14} className={state === "out" ? "text-danger" : "text-warn"} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    <span className={cn("text-xs tabular-nums", state === "out" ? "font-medium text-danger" : "text-warn")}>
                      {state === "out" ? "out" : `${item.quantity} ${item.unit} left`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">{o.inventoryCount ? "Everything is stocked. 👌" : "Track supplies on the Inventory tab to know when to buy more."}</p>
            )}
          </Card>
          <Card>
            <CardHeader title="Household spending" subtitle="This month, from finished shopping lists." action={<LinkButton size="sm" variant="ghost" href="/lifestyle/household/spending">Details</LinkButton>} />
            <ul className="space-y-2.5">
              {HOUSEHOLD_AREAS.map((a) => {
                const budget = a === "groceries" ? h.budgetGroceries : a === "cleaning" ? h.budgetCleaning : h.budgetMaintenance;
                const spent = o.spend.monthByArea[a];
                return (
                  <li key={a}>
                    <div className="mb-1 flex justify-between text-sm">
                      <span>{HOUSEHOLD_AREA_LABEL[a]}</span>
                      <span className="tabular-nums text-muted">
                        {formatMoney(spent, cur, { compact: true })}
                        {budget ? ` / ${formatMoney(budget, cur, { compact: true })}` : ""}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <div className={cn("h-full rounded-full", budget && spent > budget ? "bg-[var(--pop-coral)]" : "bg-[var(--pop-sky)]")} style={{ width: `${budget ? Math.min(100, (spent / budget) * 100) : spent ? 100 : 0}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
