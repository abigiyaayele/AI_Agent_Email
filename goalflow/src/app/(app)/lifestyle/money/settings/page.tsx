import { Card, CardHeader, cn } from "@/components/ui";
import { ArchiveCategoryButton, CategoryButton, MoneySettingsForm, type CategoryOpt } from "@/components/money/money-client";
import { MoneyHeader } from "@/components/money/money-tabs";
import { BUDGET_BUCKET_LABEL, TXN_KINDS } from "@/lib/constants";
import { requireAuth } from "@/server/auth/session";
import { listCategories, moneySetup } from "@/server/services/money";

export const metadata = { title: "Money settings" };

export default async function MoneySettingsPage() {
  const { user } = await requireAuth();
  const settings = await moneySetup(user.id);
  const cats = await listCategories(user.id, { archived: true });
  return (
    <div className="space-y-5">
      <MoneyHeader title="Money settings" subtitle="Currency, income, budget method and your categories." />
      <Card>
        <CardHeader title="Currency and budget plan" />
        <MoneySettingsForm s={{ currency: settings.currency, monthlyIncome: settings.monthlyIncome, method: settings.method, customSplit: settings.customSplit ?? null, carryOver: settings.carryOver, rates: settings.rates }} />
      </Card>
      <div className="grid gap-5 lg:grid-cols-2">
        {TXN_KINDS.map((kind) => {
          const list = cats.filter((c) => c.kind === kind);
          return (
            <Card key={kind}>
              <CardHeader title={kind === "income" ? "Income categories" : "Expense categories"} subtitle="Hidden categories keep their history." action={<CategoryButton kind={kind} />} />
              <ul className="divide-y divide-border">
                {list.map((c) => {
                  const opt: CategoryOpt = { id: c.id, name: c.name, kind: c.kind, emoji: c.emoji, color: c.color, bucket: c.bucket };
                  return (
                    <li key={c.id} className={cn("flex items-center gap-3 py-2", c.archivedAt && "opacity-50")}>
                      <span className={cn("goal-tint inline-flex size-8 shrink-0 items-center justify-center rounded-lg", `pop-${c.color}`)} aria-hidden>
                        {c.emoji}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {c.name}
                        {c.archivedAt ? <span className="ml-1 text-xs font-normal text-muted">(hidden)</span> : null}
                      </span>
                      {c.bucket ? <span className="text-xs text-muted">{BUDGET_BUCKET_LABEL[c.bucket]}</span> : null}
                      <CategoryButton kind={kind} c={opt} />
                      <ArchiveCategoryButton id={c.id} archived={Boolean(c.archivedAt)} name={c.name} />
                    </li>
                  );
                })}
              </ul>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
