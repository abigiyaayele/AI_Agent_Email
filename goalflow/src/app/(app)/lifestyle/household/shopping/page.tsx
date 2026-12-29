import Link from "next/link";
import { CheckCircle2, Repeat } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, cn } from "@/components/ui";
import { DeleteListButton, ListButton } from "@/components/household/household-client";
import { HouseholdHeader } from "@/components/household/household-bits";
import { formatMoney } from "@/lib/domain/money";
import { addDays, formatDate } from "@/lib/domain/periods";
import { describeRepeat } from "@/lib/domain/repeat";
import { generateDueLists, listShoppingLists } from "@/server/services/household";
import { needHousehold } from "../_lib/need";

export const metadata = { title: "Shopping · Household" };

export default async function ShoppingPage() {
  const { user, ctx, today } = await needHousehold();
  await generateDueLists(ctx.household.id, addDays(today, 3));
  const { lists } = await listShoppingLists(user.id);
  const cur = ctx.household.currency;
  const open = lists.filter((l) => !l.list.isTemplate && !l.list.completedAt);
  const done = lists.filter((l) => !l.list.isTemplate && l.list.completedAt).slice(0, 12);
  const templates = lists.filter((l) => l.list.isTemplate);

  return (
    <div className="space-y-5">
      <HouseholdHeader
        title="Shopping lists"
        subtitle="Lists for every trip, and repeating lists that make themselves."
        actions={
          <>
            <ListButton today={today} template />
            <ListButton today={today} />
          </>
        }
      />

      <section aria-labelledby="open-lists" className="space-y-3">
        <h2 id="open-lists" className="text-sm font-semibold uppercase tracking-wide text-muted">
          To shop · {open.length}
        </h2>
        {open.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {open.map(({ list: l, items, totals: t }) => (
              <Card key={l.id} className="lift relative flex flex-col gap-3">
                <div className="flex items-start gap-3">
                  <span className="pop-sky goal-tint inline-flex size-11 shrink-0 items-center justify-center rounded-xl text-xl" aria-hidden>
                    {l.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/lifestyle/household/shopping/${l.id}`} className="font-semibold after:absolute after:inset-0 hover:underline">
                      {l.name}
                    </Link>
                    <p className="text-xs text-muted">
                      {l.shopOn ? (l.shopOn === today ? "Shopping today" : l.shopOn < today ? `Was for ${formatDate(l.shopOn, "ccc d LLL")}` : formatDate(l.shopOn, "cccc d LLL")) : "No day set"}
                      {l.templateId ? " · repeating" : ""}
                    </p>
                  </div>
                </div>
                <p className="line-clamp-2 text-sm text-muted">{items.length ? items.map((i) => i.name).join(", ") : "No items yet."}</p>
                <div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div className="pop-green goal-fill h-full rounded-full transition-[width]" style={{ width: `${t.pct}%` }} />
                  </div>
                  <p className="mt-1 flex justify-between text-xs text-muted tabular-nums">
                    <span>
                      {t.bought} of {t.count} bought
                    </span>
                    <span>~{formatMoney(t.estimated, cur)}</span>
                  </p>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <EmptyState title="No lists to shop" action={<ListButton today={today} label="Make a list" />}>
              Make a list for your next trip, or a repeating one for things you buy every week or month.
            </EmptyState>
          </Card>
        )}
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Repeating lists" subtitle="A fresh copy appears three days before each shopping day." action={<ListButton today={today} template label="Add" />} />
          {templates.length ? (
            <ul className="divide-y divide-border">
              {templates.map(({ list: l, items }) => (
                <li key={l.id} className="flex items-center gap-3 py-2.5">
                  <span className="text-xl" aria-hidden>
                    {l.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/lifestyle/household/shopping/${l.id}`} className="font-medium hover:underline">
                      {l.name}
                    </Link>
                    <p className="flex items-center gap-1 text-xs text-muted">
                      <Repeat size={11} aria-hidden />
                      {l.repeatUnit ? describeRepeat({ unit: l.repeatUnit, every: l.repeatEvery, weekdays: l.weekdays, monthDay: l.monthDay }) : "Paused"}
                      {l.nextRun ? ` · next ${formatDate(l.nextRun, "d LLL")}` : ""} · {items.length} item{items.length === 1 ? "" : "s"}
                    </p>
                  </div>
                  <DeleteListButton id={l.id} name={l.name} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Groceries every week, cleaning supplies every month, toiletries every two months: set it once and the list turns up by itself.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Finished trips" />
          {done.length ? (
            <ul className="divide-y divide-border">
              {done.map(({ list: l, totals: t }) => (
                <li key={l.id} className="flex items-center gap-3 py-2.5 text-sm">
                  <CheckCircle2 size={16} className="text-[var(--pop-green)]" aria-hidden />
                  <Link href={`/lifestyle/household/shopping/${l.id}`} className="min-w-0 flex-1 truncate hover:underline">
                    {l.emoji} {l.name}
                  </Link>
                  <span className="text-xs text-muted">{formatDate(l.completedOn, "d LLL")}</span>
                  <span className={cn("tabular-nums", t.estimated && t.actual > t.estimated ? "text-danger" : "")}>{formatMoney(t.actual, cur)}</span>
                  {l.transactionId ? <Badge tone="ok">recorded</Badge> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">When you finish a list, what you paid shows here and can go straight into your Money & Budgeting.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
