import Link from "next/link";
import { CalendarDays, CalendarRange, Receipt, Wallet } from "lucide-react";
import { Card, CardHeader, Stat, cn } from "@/components/ui";
import { HouseholdSettingsForm } from "@/components/household/household-client";
import { HouseholdHeader } from "@/components/household/household-bits";
import { AreaSpendChart } from "@/components/money/charts";
import { HOUSEHOLD_AREAS, HOUSEHOLD_AREA_LABEL, SHOP_CATEGORY_LABEL, type ShopCategory } from "@/lib/constants";
import { budgetState, formatMoney } from "@/lib/domain/money";
import { householdSpending } from "@/server/services/household";
import { needHousehold } from "../_lib/need";

export const metadata = { title: "Spending · Household" };

export default async function HouseholdSpendingPage() {
  const { user, ctx, today } = await needHousehold();
  const sp = await householdSpending(user.id, today);
  const h = ctx.household;
  const cur = h.currency;
  const budgets = { groceries: h.budgetGroceries, cleaning: h.budgetCleaning, maintenance: h.budgetMaintenance };
  const totalState = budgetState(sp.month, h.budgetTotal);

  return (
    <div className="space-y-5">
      <HouseholdHeader title="Household spending" subtitle="What finished shopping lists cost, against your household budget." />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="sky" icon={<CalendarDays size={18} />} label="This week" value={formatMoney(sp.week, cur, { compact: true })} />
        <Stat
          tone={totalState === "over" ? "coral" : totalState === "near" ? "orange" : "green"}
          icon={<Wallet size={18} />}
          label="This month"
          value={formatMoney(sp.month, cur, { compact: true })}
          hint={h.budgetTotal ? `${Math.round((sp.month / h.budgetTotal) * 100)}% of ${formatMoney(h.budgetTotal, cur, { compact: true })}` : "no budget set"}
        />
        <Stat tone="violet" icon={<CalendarRange size={18} />} label="This year" value={formatMoney(sp.year, cur, { compact: true })} />
        <Stat
          tone="teal"
          icon={<Receipt size={18} />}
          label="Vs estimates"
          value={sp.monthEstimated ? `${sp.month > sp.monthEstimated ? "+" : ""}${formatMoney(sp.month - sp.monthEstimated, cur, { compact: true })}` : "–"}
          hint="this month, paid minus planned"
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="Last 12 months" subtitle="By area." />
          <AreaSpendChart data={sp.months} currency={cur} />
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Budget this month" />
          <ul className="space-y-4">
            {HOUSEHOLD_AREAS.map((a) => {
              const b = budgets[a];
              const spent = sp.monthByArea[a];
              const st = budgetState(spent, b);
              return (
                <li key={a}>
                  <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium">{HOUSEHOLD_AREA_LABEL[a]}</span>
                    <span className="tabular-nums text-muted">
                      {formatMoney(spent, cur)}
                      {b ? ` of ${formatMoney(b, cur)}` : ""}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                    <div className={cn("h-full rounded-full transition-[width]", st === "over" ? "bg-[var(--pop-coral)]" : st === "near" ? "bg-[var(--pop-orange)]" : "bg-[var(--pop-green)]")} style={{ width: `${b ? Math.min(100, (spent / b) * 100) : spent ? 100 : 0}%` }} />
                  </div>
                  <p className={cn("mt-0.5 text-xs", st === "over" ? "text-danger" : "text-muted")}>
                    {!b ? "No limit set" : st === "over" ? `${formatMoney(spent - b, cur)} over` : `${formatMoney(b - spent, cur)} left`}
                  </p>
                </li>
              );
            })}
          </ul>
          {sp.biggest.length ? (
            <>
              <h3 className="mt-5 mb-2 text-sm font-semibold">Biggest this month</h3>
              <ul className="space-y-1 text-sm">
                {sp.biggest.slice(0, 5).map(([cat, v]) => (
                  <li key={cat} className="flex justify-between">
                    <span>
                      {SHOP_CATEGORY_LABEL[cat as ShopCategory]?.emoji} {SHOP_CATEGORY_LABEL[cat as ShopCategory]?.label ?? cat}
                    </span>
                    <span className="tabular-nums">{formatMoney(v, cur)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Card>
      </div>

      <Card>
        <CardHeader title="Household settings and budget" subtitle="Shared with everyone in the household. Alerts go to everyone when spending passes a limit." />
        <HouseholdSettingsForm v={{ name: h.name, size: h.size, currency: h.currency, budgetTotal: h.budgetTotal, budgetGroceries: h.budgetGroceries, budgetCleaning: h.budgetCleaning, budgetMaintenance: h.budgetMaintenance }} />
        <p className="mt-4 border-t border-border pt-3 text-xs text-muted">
          When you finish a shopping list you can record it as an expense in your own{" "}
          <Link href="/lifestyle/money" className="underline">
            Money & Budgeting
          </Link>
          , so it counts towards your personal budget too.
        </p>
      </Card>
    </div>
  );
}
