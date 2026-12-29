import Link from "next/link";
import { AlarmClock, CalendarCheck, Receipt } from "lucide-react";
import { Card, CardHeader, EmptyState, Stat } from "@/components/ui";
import { BillButton, BillMenu, PayBillButton, type CategoryOpt } from "@/components/money/money-client";
import { BillLine } from "@/components/money/money-bits";
import { MoneyHeader } from "@/components/money/money-tabs";
import { billStatus, formatMoney, toBase } from "@/lib/domain/money";
import { addDays, todayIn } from "@/lib/domain/periods";
import { repeatDates } from "@/lib/domain/repeat";
import { requireAuth } from "@/server/auth/session";
import { billRepeat, listBills, listCategories, moneySetup } from "@/server/services/money";

export const metadata = { title: "Bills" };

export default async function BillsPage({ searchParams }: { searchParams: Promise<{ archived?: string }> }) {
  const { user, prefs } = await requireAuth();
  const sp = await searchParams;
  const archived = sp.archived === "1";
  const today = todayIn(prefs.timezone);
  const settings = await moneySetup(user.id);
  const [bills, cats] = await Promise.all([listBills(user.id, { archived }), listCategories(user.id)]);
  const cur = settings.currency;
  const opts: CategoryOpt[] = cats.map((c) => ({ id: c.id, name: c.name, kind: c.kind, emoji: c.emoji, color: c.color, bucket: c.bucket }));
  const overdue = bills.filter((b) => billStatus(b.nextDue, today) === "overdue");
  const soon = bills.filter((b) => billStatus(b.nextDue, today) === "due_soon");
  const later = bills.filter((b) => !overdue.includes(b) && !soon.includes(b));
  // What the bills cost in the next 30 days, every due date counted.
  const in30 = addDays(today, 30);
  const next30 = bills.reduce((n, b) => {
    if (!b.nextDue) return n;
    const count = repeatDates(billRepeat(b), b.nextDue, in30, 60).length;
    return n + (toBase(b.amount * count, b.currency, cur, settings.rates) ?? 0);
  }, 0);
  const value = (b: (typeof bills)[number]) => ({
    id: b.id,
    name: b.name,
    emoji: b.emoji,
    amount: b.amount,
    currency: b.currency,
    categoryId: b.categoryId,
    repeatUnit: b.repeatUnit,
    repeatEvery: b.repeatEvery,
    weekdays: b.weekdays ?? [],
    monthDay: b.monthDay,
    startDate: b.startDate,
    endDate: b.endDate,
    remindDaysBefore: b.remindDaysBefore,
    paymentMethod: b.paymentMethod,
    notes: b.notes,
  });
  const actions = (b: (typeof bills)[number]) => (
    <>
      {!archived && b.nextDue ? <PayBillButton id={b.id} name={b.name} amount={b.amount} currency={b.currency} today={today} paymentMethod={b.paymentMethod} /> : null}
      <BillButton v={value(b)} categories={opts} currency={cur} today={today} />
      <BillMenu id={b.id} name={b.name} archived={archived} />
    </>
  );
  const section = (title: string, list: typeof bills, subtitle?: string, danger?: boolean) =>
    list.length ? (
      <Card className={danger ? "border-danger/40" : undefined}>
        <CardHeader title={title} subtitle={subtitle} />
        <ul className="divide-y divide-border">
          {list.map((b) => (
            <BillLine key={b.id} b={b} today={today} actions={actions(b)} />
          ))}
        </ul>
      </Card>
    ) : null;

  return (
    <div className="space-y-5">
      <MoneyHeader
        title={archived ? "Stopped bills" : "Bills & recurring expenses"}
        subtitle={archived ? <Link href="/lifestyle/money/bills" className="hover:underline">← Back to bills</Link> : "Rent, internet, electricity, subscriptions: never miss a due date."}
        actions={archived ? undefined : <BillButton categories={opts} currency={cur} today={today} />}
      />
      {!archived && bills.length ? (
        <div className="grid grid-cols-3 gap-3">
          <Stat tone={overdue.length ? "coral" : "green"} icon={<AlarmClock size={18} />} label="Overdue" value={overdue.length} hint={overdue.length ? "pay or skip them" : "all caught up"} />
          <Stat tone="sun" icon={<CalendarCheck size={18} />} label="Due this week" value={soon.length} />
          <Stat tone="sky" icon={<Receipt size={18} />} label="Next 30 days" value={formatMoney(next30, cur, { compact: true })} hint={`${bills.length} recurring bill${bills.length === 1 ? "" : "s"}`} />
        </div>
      ) : null}
      {bills.length ? (
        <>
          {section("Overdue", overdue, "Mark them paid, or skip a payment you didn't need to make.", true)}
          {section("Due in the next 7 days", soon)}
          {section(archived ? "Stopped" : "Later", later)}
        </>
      ) : (
        <EmptyState title={archived ? "No stopped bills" : "No recurring bills yet"} action={archived ? undefined : <BillButton categories={opts} currency={cur} today={today} />}>
          {archived ? null : "Add rent, internet, electricity, water, a gym membership or subscriptions. Each can repeat on any schedule and remind you before it's due."}
        </EmptyState>
      )}
      {!archived ? (
        <p className="text-center text-sm">
          <Link href="/lifestyle/money/bills?archived=1" className="text-muted hover:underline">
            Stopped bills
          </Link>
        </p>
      ) : null}
    </div>
  );
}
