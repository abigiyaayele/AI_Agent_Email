import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, cn } from "@/components/ui";
import { ActualPrice, CompleteListButton, DeleteListButton, ItemCheck, ItemControls, ListButton, QuickAddItem, SaveTemplateButton } from "@/components/household/household-client";
import { HouseholdHeader } from "@/components/household/household-bits";
import { SHOP_CATEGORIES, SHOP_CATEGORY_LABEL } from "@/lib/constants";
import { formatMoney } from "@/lib/domain/money";
import { formatDate } from "@/lib/domain/periods";
import { describeRepeat } from "@/lib/domain/repeat";
import { listInventory, listShoppingLists } from "@/server/services/household";
import { needHousehold } from "../../_lib/need";

export const metadata = { title: "Shopping list · Household" };

export default async function ShoppingListPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, ctx, today } = await needHousehold();
  const [{ lists }, inv] = await Promise.all([listShoppingLists(user.id), listInventory(user.id, today)]);
  const found = lists.find((l) => l.list.id === id);
  if (!found) notFound();
  const { list: l, items, totals: t } = found;
  const cur = ctx.household.currency;
  const done = Boolean(l.completedAt);
  const inventory = inv.items.map((i) => ({ id: i.item.id, name: i.item.name }));
  const listValues = { id: l.id, name: l.name, emoji: l.emoji, shopOn: l.shopOn, isTemplate: l.isTemplate, repeatUnit: l.repeatUnit, repeatEvery: l.repeatEvery, weekdays: l.weekdays ?? [], monthDay: l.monthDay, startDate: l.startDate, endDate: l.endDate };
  const byCat = SHOP_CATEGORIES.map((c) => ({ c, rows: items.filter((i) => i.category === c) })).filter((g) => g.rows.length);
  const doneBy = ctx.members.find((m) => m.userId === l.completedBy);

  return (
    <div className="space-y-5">
      <HouseholdHeader
        title={
          <span className="inline-flex items-center gap-2">
            <span aria-hidden>{l.emoji}</span> {l.name}
          </span>
        }
        subtitle={
          l.isTemplate
            ? `Repeating list · ${l.repeatUnit ? describeRepeat({ unit: l.repeatUnit, every: l.repeatEvery, weekdays: l.weekdays, monthDay: l.monthDay }) : "paused"}${l.nextRun ? ` · next list ${formatDate(l.nextRun, "ccc d LLL")}` : ""}`
            : done
              ? `Finished ${formatDate(l.completedOn, "cccc d LLL")}${doneBy ? ` by ${doneBy.name}` : ""}`
              : l.shopOn
                ? `Shopping ${l.shopOn === today ? "today" : formatDate(l.shopOn, "cccc d LLL")}`
                : "No shopping day set"
        }
        actions={
          <>
            <Link href="/lifestyle/household/shopping" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
              <ArrowLeft size={14} aria-hidden /> All lists
            </Link>
            {!done ? <ListButton v={listValues} today={today} /> : null}
            {!l.isTemplate ? <SaveTemplateButton listId={l.id} name={l.name} emoji={l.emoji} today={today} /> : null}
            <DeleteListButton id={l.id} name={l.name} after="/lifestyle/household/shopping" />
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          {!done ? (
            <Card>
              <CardHeader title="Add items" subtitle={l.isTemplate ? "These go on every list this makes." : undefined} />
              <QuickAddItem listId={l.id} currency={cur} />
            </Card>
          ) : null}
          {byCat.length ? (
            byCat.map(({ c, rows }) => (
              <Card key={c}>
                <CardHeader title={`${SHOP_CATEGORY_LABEL[c].emoji} ${SHOP_CATEGORY_LABEL[c].label}`} />
                <ul className="divide-y divide-border">
                  {rows.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                      {!l.isTemplate ? <ItemCheck id={i.id} name={i.name} purchased={i.purchased} locked={done} /> : null}
                      <div className="min-w-0 flex-1 basis-40">
                        <p className={cn("font-medium", i.purchased && "text-muted line-through")}>
                          {i.name}
                          {i.priority === "high" ? (
                            <Badge tone="danger" className="ml-1.5">
                              must have
                            </Badge>
                          ) : null}
                        </p>
                        <p className="text-xs text-muted">
                          {i.quantity} {i.unit}
                          {i.estimatedPrice !== null ? ` · ~${formatMoney(i.estimatedPrice, cur)}` : ""}
                          {i.notes ? ` · ${i.notes}` : ""}
                        </p>
                      </div>
                      {i.purchased && !l.isTemplate ? done ? <span className="text-sm tabular-nums">{formatMoney(i.actualPrice ?? i.estimatedPrice ?? 0, cur)}</span> : <ActualPrice id={i.id} value={i.actualPrice} currency={cur} name={i.name} /> : null}
                      <div className="flex items-center">
                        <ItemControls
                          listId={l.id}
                          purchased={i.purchased}
                          locked={done}
                          inventory={inventory}
                          v={{ id: i.id, name: i.name, category: i.category, quantity: i.quantity, unit: i.unit, estimatedPrice: i.estimatedPrice, actualPrice: i.actualPrice, purchasedOn: i.purchasedOn, priority: i.priority, notes: i.notes, inventoryId: i.inventoryId }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            ))
          ) : (
            <Card>
              <EmptyState title="This list is empty">Add what you need above. Prices are optional, but they let GoalFlow track your household budget.</EmptyState>
            </Card>
          )}
        </div>

        <aside className="space-y-5">
          <Card className="lg:sticky lg:top-20">
            <CardHeader title="Totals" />
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">Items</dt>
                <dd className="tabular-nums">{t.count}</dd>
              </div>
              {!l.isTemplate ? (
                <div className="flex justify-between">
                  <dt className="text-muted">Bought</dt>
                  <dd className="tabular-nums">
                    {t.bought} of {t.count}
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between">
                <dt className="text-muted">Estimated</dt>
                <dd className="tabular-nums">{formatMoney(t.estimated, cur)}</dd>
              </div>
              {!l.isTemplate ? (
                <div className="flex justify-between border-t border-border pt-2 font-semibold">
                  <dt>Spent</dt>
                  <dd className={cn("tabular-nums", t.estimated && t.actual > t.estimated ? "text-danger" : "")}>{formatMoney(t.actual, cur)}</dd>
                </div>
              ) : null}
            </dl>
            {!l.isTemplate ? (
              <div className="mt-4 space-y-2">
                {!done ? (
                  <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                    <div className="pop-green goal-fill h-full rounded-full transition-[width]" style={{ width: `${t.pct}%` }} />
                  </div>
                ) : null}
                <CompleteListButton id={l.id} bought={t.bought} total={formatMoney(t.actual, cur)} currency={cur} done={done} />
                {done && l.transactionId ? (
                  <p className="text-xs text-muted">
                    Recorded as an expense in{" "}
                    <Link href="/lifestyle/money/transactions" className="underline">
                      Money & Budgeting
                    </Link>
                    .
                  </p>
                ) : null}
              </div>
            ) : null}
          </Card>
        </aside>
      </div>
    </div>
  );
}
