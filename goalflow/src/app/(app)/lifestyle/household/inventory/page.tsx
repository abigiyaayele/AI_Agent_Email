import Link from "next/link";
import { Boxes, PackageOpen, PackageX, ShoppingBasket } from "lucide-react";
import { Badge, Card, CardHeader, EmptyState, Stat, cn } from "@/components/ui";
import { DeleteInventoryButton, InventoryButton, RestockButton, StockStepper } from "@/components/household/household-client";
import { HouseholdHeader } from "@/components/household/household-bits";
import { SHOP_CATEGORIES, SHOP_CATEGORY_LABEL } from "@/lib/constants";
import { formatMoney } from "@/lib/domain/money";
import { formatDate } from "@/lib/domain/periods";
import { listInventory } from "@/server/services/household";
import { needHousehold } from "../_lib/need";

export const metadata = { title: "Inventory · Household" };

type SP = { show?: string };

export default async function InventoryPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { user, ctx, today } = await needHousehold();
  const { items } = await listInventory(user.id, today);
  const cur = ctx.household.currency;
  const out = items.filter((i) => i.state === "out");
  const low = items.filter((i) => i.state === "low");
  const due = items.filter((i) => i.state === "ok" && i.replenish && i.replenish <= today);
  const shown = sp.show === "low" ? items.filter((i) => i.state !== "ok" || (i.replenish && i.replenish <= today)) : items;
  const groups = SHOP_CATEGORIES.map((c) => ({ c, rows: shown.filter((i) => i.item.category === c) })).filter((g) => g.rows.length);
  const chip = (active: boolean) => cn("rounded-full border px-3 py-1 text-sm transition-colors", active ? "border-transparent bg-accent text-accent-fg" : "border-border hover:bg-surface-2");

  return (
    <div className="space-y-5">
      <HouseholdHeader title="Inventory" subtitle="What you have at home, and what to buy before it runs out." actions={<InventoryButton />} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="sky" icon={<Boxes size={18} />} label="Items tracked" value={items.length} />
        <Stat tone="orange" icon={<PackageOpen size={18} />} label="Running low" value={low.length} />
        <Stat tone="coral" icon={<PackageX size={18} />} label="Out of stock" value={out.length} />
        <Stat tone="violet" icon={<ShoppingBasket size={18} />} label="Due to rebuy" value={due.length} hint="from how often you buy them" />
      </div>

      {out.length + low.length + due.length ? (
        <div className="hero-wash flex flex-wrap items-center gap-3 rounded-2xl border border-border p-4">
          <p className="flex-1 text-sm">
            <span className="font-semibold">{out.length + low.length + due.length} items</span> need buying soon: {[...out, ...low, ...due].map((i) => i.item.name).slice(0, 6).join(", ")}
            {out.length + low.length + due.length > 6 ? "…" : ""}
          </p>
          <RestockButton ids="low" label="Add them to my shopping list" variant="primary" />
        </div>
      ) : null}

      <nav aria-label="Filter inventory" className="flex gap-1.5">
        <Link href="/lifestyle/household/inventory" className={chip(sp.show !== "low")}>
          Everything
        </Link>
        <Link href="/lifestyle/household/inventory?show=low" className={chip(sp.show === "low")}>
          Needs buying
        </Link>
      </nav>

      {!items.length ? (
        <Card>
          <EmptyState title="Nothing tracked yet" action={<InventoryButton label="Add your first item" />}>
            Add things you keep at home, like rice, oil, soap or toilet paper, with the least you want to have. GoalFlow tells everyone when they run low and adds them to the shopping list for you.
          </EmptyState>
        </Card>
      ) : !groups.length ? (
        <Card>
          <EmptyState title="All stocked up 👌">Nothing needs buying right now.</EmptyState>
        </Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {groups.map(({ c, rows }) => (
            <Card key={c}>
              <CardHeader title={`${SHOP_CATEGORY_LABEL[c].emoji} ${SHOP_CATEGORY_LABEL[c].label}`} />
              <ul className="divide-y divide-border">
                {rows.map(({ item: i, state, replenish }) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                    <div className="min-w-0 flex-1 basis-36">
                      <p className="flex items-center gap-1.5 font-medium">
                        {i.name}
                        {state === "out" ? <Badge tone="danger">out</Badge> : state === "low" ? <Badge tone="warn">low</Badge> : replenish && replenish <= today ? <Badge tone="accent">rebuy</Badge> : null}
                      </p>
                      <p className="text-xs text-muted">
                        Keep at least {i.minQuantity} {i.unit}
                        {i.estimatedCost !== null ? ` · ~${formatMoney(i.estimatedCost, cur)}` : ""}
                        {i.lastPurchased ? ` · bought ${formatDate(i.lastPurchased, "d LLL")}` : ""}
                        {replenish && state === "ok" ? ` · rebuy ${formatDate(replenish, "d LLL")}` : ""}
                      </p>
                    </div>
                    <StockStepper id={i.id} name={i.name} quantity={i.quantity} unit={i.unit} />
                    <div className="flex items-center">
                      {state !== "ok" ? <RestockButton ids={[i.id]} label="To list" /> : null}
                      <InventoryButton
                        v={{ id: i.id, name: i.name, category: i.category, quantity: i.quantity, unit: i.unit, minQuantity: i.minQuantity, repeatUnit: i.repeatUnit, repeatEvery: i.repeatEvery, lastPurchased: i.lastPurchased, estimatedCost: i.estimatedCost, notes: i.notes }}
                      />
                      <DeleteInventoryButton id={i.id} name={i.name} />
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
