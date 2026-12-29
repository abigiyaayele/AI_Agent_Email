import type { ReactNode } from "react";
import { Badge, cn } from "@/components/ui";
import { PAYMENT_METHOD_LABEL } from "@/lib/constants";
import { billStatus, dueLabel, formatMoney, type BudgetState } from "@/lib/domain/money";
import { formatDate } from "@/lib/domain/periods";
import { describeRepeat } from "@/lib/domain/repeat";
import type * as s from "@/server/db/schema";

export function CategoryIcon({ c, size = "md" }: { c: Pick<s.MoneyCategory, "emoji" | "color"> | null; size?: "sm" | "md" | "lg" }) {
  return (
    <span
      className={cn(
        "goal-tint inline-flex shrink-0 items-center justify-center",
        `pop-${c?.color ?? "slate"}`,
        size === "sm" ? "size-7 rounded-lg text-sm" : size === "lg" ? "size-12 rounded-2xl text-2xl" : "size-9 rounded-xl text-base",
      )}
      aria-hidden
    >
      {c?.emoji ?? "❔"}
    </span>
  );
}

export function Amount({ value, currency, kind, className }: { value: number; currency: string; kind?: "income" | "expense"; className?: string }) {
  return (
    <span className={cn("font-semibold whitespace-nowrap tabular-nums", kind === "income" && "text-ok", className)}>
      {kind === "income" ? "+" : kind === "expense" ? "−" : ""}
      {formatMoney(value, currency)}
    </span>
  );
}

const STATE_TONE: Record<BudgetState, string> = { none: "bg-accent", ok: "bg-[var(--pop-green)]", near: "bg-[var(--pop-sun)]", over: "bg-[var(--pop-coral)]" };

/** Spent against a limit: green, amber from 80%, red past the limit. */
export function BudgetBar({ spent, limit, state, label }: { spent: number; limit: number | null; state: BudgetState; label: string }) {
  const pct = limit ? Math.min(100, (spent / limit) * 100) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(limit ? (spent / limit) * 100 : 0)}>
      <div className={cn("h-full rounded-full transition-[width] duration-500", STATE_TONE[state])} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function BudgetStateBadge({ state }: { state: BudgetState }) {
  if (state === "over") return <Badge tone="danger">Over budget</Badge>;
  if (state === "near") return <Badge tone="warn">Close to limit</Badge>;
  if (state === "ok") return <Badge tone="ok">On track</Badge>;
  return null;
}

export function TxnLine({ t, category, actions }: { t: s.MoneyTransaction; category: s.MoneyCategory | null; actions?: ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <CategoryIcon c={category} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{t.title || category?.name || (t.kind === "income" ? "Income" : "Expense")}</p>
        <p className="truncate text-xs text-muted">
          {formatDate(t.date, "d LLL")}
          {category && t.title ? ` · ${category.name}` : ""}
          {t.paymentMethod ? ` · ${PAYMENT_METHOD_LABEL[t.paymentMethod]}` : ""}
          {t.note ? ` · ${t.note}` : ""}
        </p>
      </div>
      <Amount value={t.amount} currency={t.currency} kind={t.kind} className={t.kind === "expense" ? "text-fg" : undefined} />
      {actions}
    </li>
  );
}

export function BillLine({ b, today, actions }: { b: s.Bill; today: string; actions?: ReactNode }) {
  const st = billStatus(b.nextDue, today);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <span className={cn("goal-tint inline-flex size-10 shrink-0 items-center justify-center rounded-xl text-lg", st === "overdue" ? "pop-coral" : st === "due_soon" ? "pop-sun" : "pop-sky")} aria-hidden>
        {b.emoji}
      </span>
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate font-medium">{b.name}</p>
        <p className="truncate text-xs text-muted">
          {describeRepeat({ unit: b.repeatUnit, every: b.repeatEvery, weekdays: b.weekdays, monthDay: b.monthDay })}
          {b.lastPaidOn ? ` · last paid for ${formatDate(b.lastPaidOn, "d LLL")}` : ""}
        </p>
      </div>
      <div className="text-right">
        <Amount value={b.amount} currency={b.currency} />
        <p className="text-xs">
          {b.nextDue ? (
            <span className={cn(st === "overdue" ? "font-medium text-danger" : st === "due_soon" ? "text-warn" : "text-muted")}>
              {dueLabel(b.nextDue, today)} · {formatDate(b.nextDue, "d LLL")}
            </span>
          ) : (
            <span className="text-muted">Ended</span>
          )}
        </p>
      </div>
      {actions ? <div className="flex items-center gap-1">{actions}</div> : null}
    </li>
  );
}

/** A circular progress ring for savings goals. */
export function Ring({ pct, color, size = 64, children }: { pct: number; color: string; size?: number; children?: ReactNode }) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return (
    <span className={cn("relative inline-flex shrink-0 items-center justify-center", `pop-${color}`)} style={{ width: size, height: size }}>
      <svg viewBox="0 0 60 60" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="30" cy="30" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="6" />
        <circle cx="30" cy="30" r={r} fill="none" className="goal-stroke transition-[stroke-dashoffset] duration-700" strokeWidth="6" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, pct) / 100)} />
      </svg>
      <span className="relative text-xl">{children}</span>
    </span>
  );
}
