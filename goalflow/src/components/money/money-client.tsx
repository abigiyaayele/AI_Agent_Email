"use client";

import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Check, Pencil, Plus, SkipForward, Sparkles, Trash2 } from "lucide-react";
import { Button, Field, Input, Select, Textarea, cn } from "@/components/ui";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { ConfirmButton, Dialog } from "@/components/ui/dialog";
import { celebrate } from "@/components/ui/celebrate";
import { LookPicker, RepeatPicker } from "@/components/lifestyle/pickers";
import {
  BUDGET_BUCKETS,
  BUDGET_BUCKET_LABEL,
  BUDGET_METHODS,
  BUDGET_METHOD_LABEL,
  BUDGET_METHOD_SPLIT,
  CURRENCIES,
  CURRENCY_LABEL,
  MONEY_EMOJIS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL,
  SAVINGS_PRIORITIES,
  type BudgetBucket,
  type BudgetMethod,
  type HabitColor,
  type PaymentMethod,
  type RepeatUnit,
  type SavingsPriority,
  type TxnKind,
} from "@/lib/constants";
import type { ActionResult } from "@/lib/validation/common";
import {
  applyBudgetMethodAction,
  archiveBillAction,
  archiveCategoryAction,
  archiveSavingsGoalAction,
  contributeAction,
  deleteBillAction,
  deleteSavingsGoalAction,
  deleteTransactionAction,
  payBillAction,
  saveBillAction,
  saveCategoryAction,
  saveMoneySettingsAction,
  saveSavingsGoalAction,
  saveTransactionAction,
  setBudgetLimitAction,
  skipBillAction,
} from "@/server/actions/money";

export type CategoryOpt = { id: string; name: string; kind: TxnKind; emoji: string; color: HabitColor; bucket: BudgetBucket | null };

function CurrencySelect({ name = "currency", value, id }: { name?: string; value: string; id?: string }) {
  return (
    <Select id={id} name={name} defaultValue={value}>
      {CURRENCIES.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </Select>
  );
}

function PaymentSelect({ value, id }: { value: PaymentMethod | null; id?: string }) {
  return (
    <Select id={id} name="paymentMethod" defaultValue={value ?? ""}>
      <option value="">Not set</option>
      {PAYMENT_METHODS.map((m) => (
        <option key={m} value={m}>
          {PAYMENT_METHOD_LABEL[m]}
        </option>
      ))}
    </Select>
  );
}

function CategorySelect({ categories, kind, value, id, name = "categoryId" }: { categories: CategoryOpt[]; kind: TxnKind; value: string | null; id?: string; name?: string }) {
  const list = categories.filter((c) => c.kind === kind);
  return (
    <Select id={id} name={name} defaultValue={value && list.some((c) => c.id === value) ? value : (list[0]?.id ?? "")} key={kind}>
      {list.map((c) => (
        <option key={c.id} value={c.id}>
          {c.emoji} {c.name}
        </option>
      ))}
      <option value="">No category</option>
    </Select>
  );
}

/** Adds the closing behaviour every dialog form here shares: close and refresh on success. */
function useDialog() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return { open, setOpen, done: () => (setOpen(false), router.refresh()) };
}

// ---------------------------------------------------------------- transactions

export type TxnValues = {
  id?: string;
  kind: TxnKind;
  amount: number | null;
  currency: string;
  categoryId: string | null;
  date: string;
  title: string;
  note: string;
  paymentMethod: PaymentMethod | null;
};

function TransactionForm({ v, categories, onDone }: { v: TxnValues; categories: CategoryOpt[]; onDone: () => void }) {
  const [kind, setKind] = useState<TxnKind>(v.kind);
  const action = saveTransactionAction.bind(null, v.id ?? null) as (p: unknown, fd: FormData) => Promise<ActionResult>;
  return (
    <ActionForm action={action} onSuccess={onDone} className="space-y-3">
      <div role="radiogroup" aria-label="Type" className="grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
        {(["expense", "income"] as const).map((k) => (
          <label key={k} className="cursor-pointer">
            <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="peer sr-only" />
            <span className={cn("block rounded-lg py-1.5 text-center text-sm peer-focus-visible:ring-2 peer-focus-visible:ring-accent", kind === k ? (k === "income" ? "bg-surface font-medium text-ok shadow-sm" : "bg-surface font-medium text-danger shadow-sm") : "text-muted")}>
              {k === "income" ? "Income" : "Expense"}
            </span>
          </label>
        ))}
      </div>
      <div className="grid grid-cols-[1fr_7rem] gap-2">
        <Field label="Amount" htmlFor="txn-amount">
          <Input id="txn-amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={v.amount ?? ""} required autoFocus aria-describedby="amount-error" />
          <FieldError name="amount" />
        </Field>
        <Field label="Currency" htmlFor="txn-currency">
          <CurrencySelect id="txn-currency" value={v.currency} />
        </Field>
      </div>
      <Field label="What was it?" htmlFor="txn-title">
        <Input id="txn-title" name="title" defaultValue={v.title} maxLength={120} placeholder={kind === "income" ? "December salary" : "Groceries at the market"} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Category" htmlFor="txn-category">
          <CategorySelect id="txn-category" categories={categories} kind={kind} value={v.categoryId} />
          <FieldError name="categoryId" />
        </Field>
        <Field label="Date" htmlFor="txn-date">
          <Input id="txn-date" name="date" type="date" defaultValue={v.date} required />
          <FieldError name="date" />
        </Field>
      </div>
      <Field label="Payment method" htmlFor="txn-pay">
        <PaymentSelect id="txn-pay" value={v.paymentMethod} />
      </Field>
      <Field label="Note" htmlFor="txn-note">
        <Textarea id="txn-note" name="note" rows={2} defaultValue={v.note} maxLength={2000} />
      </Field>
      <div className="flex justify-end">
        <SubmitButton>{v.id ? "Save" : kind === "income" ? "Add income" : "Add expense"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function AddTransactionButton({ categories, currency, today, kind = "expense", label, variant = "primary", size = "md" }: { categories: CategoryOpt[]; currency: string; today: string; kind?: TxnKind; label?: ReactNode; variant?: "primary" | "secondary"; size?: "sm" | "md" }) {
  const d = useDialog();
  return (
    <>
      <Button variant={variant} size={size} onClick={() => d.setOpen(true)}>
        <Plus size={15} aria-hidden /> {label ?? "Add transaction"}
      </Button>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={kind === "income" ? "Add income" : "Add a transaction"}>
        <TransactionForm v={{ kind, amount: null, currency, categoryId: null, date: today, title: "", note: "", paymentMethod: null }} categories={categories} onDone={d.done} />
      </Dialog>
    </>
  );
}

export function TransactionActions({ v, categories, locked }: { v: TxnValues & { id: string }; categories: CategoryOpt[]; locked?: string }) {
  const d = useDialog();
  const router = useRouter();
  return (
    <div className="flex items-center">
      <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${v.title || "transaction"}`}>
        <Pencil size={14} aria-hidden />
      </Button>
      <ConfirmButton
        title="Delete this transaction?"
        description={locked ?? "It will be removed from your totals and budgets."}
        onConfirm={async () => {
          await deleteTransactionAction(v.id);
          router.refresh();
        }}
      >
        <Trash2 size={14} aria-label={`Delete ${v.title || "transaction"}`} />
      </ConfirmButton>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title="Edit transaction">
        <TransactionForm v={v} categories={categories} onDone={d.done} />
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------- categories

function CategoryForm({ c, onDone }: { c: Partial<CategoryOpt> & { kind: TxnKind }; onDone: () => void }) {
  const action = saveCategoryAction.bind(null, c.id ?? null) as (p: unknown, fd: FormData) => Promise<ActionResult>;
  return (
    <ActionForm action={action} onSuccess={onDone} className="space-y-3">
      <input type="hidden" name="kind" value={c.kind} />
      <Field label="Name" htmlFor="cat-name">
        <Input id="cat-name" name="name" defaultValue={c.name ?? ""} required maxLength={60} autoFocus />
        <FieldError name="name" />
      </Field>
      {c.kind === "expense" ? (
        <Field label="Part of the budget" htmlFor="cat-bucket" hint="Used by 50/30/20-style plans.">
          <Select id="cat-bucket" name="bucket" defaultValue={c.bucket ?? "wants"}>
            {BUDGET_BUCKETS.map((b) => (
              <option key={b} value={b}>
                {BUDGET_BUCKET_LABEL[b]}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <LookPicker emojis={MONEY_EMOJIS} emoji={c.emoji ?? "✨"} color={c.color ?? "violet"} />
      <div className="flex justify-end">
        <SubmitButton>{c.id ? "Save" : "Add category"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function CategoryButton({ c, kind }: { c?: CategoryOpt; kind: TxnKind }) {
  const d = useDialog();
  return (
    <>
      {c ? (
        <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${c.name}`}>
          <Pencil size={14} aria-hidden />
        </Button>
      ) : (
        <Button size="sm" onClick={() => d.setOpen(true)}>
          <Plus size={14} aria-hidden /> {kind === "income" ? "Income category" : "Expense category"}
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={c ? "Edit category" : "New category"}>
        <CategoryForm c={c ?? { kind }} onDone={d.done} />
      </Dialog>
    </>
  );
}

export function ArchiveCategoryButton({ id, archived, name }: { id: string; archived: boolean; name: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      aria-label={archived ? `Show ${name} again` : `Hide ${name}`}
      title={archived ? "Show again" : "Hide from pickers (history is kept)"}
      onClick={() => start(async () => (await archiveCategoryAction(id, !archived), router.refresh()))}
    >
      {archived ? <ArchiveRestore size={14} aria-hidden /> : <Archive size={14} aria-hidden />}
    </Button>
  );
}

// ---------------------------------------------------------------- settings

export function MoneySettingsForm({ s }: { s: { currency: string; monthlyIncome: number | null; method: BudgetMethod; customSplit: Partial<Record<BudgetBucket, number>> | null; carryOver: boolean; rates: Record<string, number> } }) {
  const [method, setMethod] = useState<BudgetMethod>(s.method);
  const [currency, setCurrency] = useState(s.currency);
  const router = useRouter();
  const split = method === "custom" ? s.customSplit : method !== "none" ? BUDGET_METHOD_SPLIT[method] : null;
  return (
    <ActionForm action={saveMoneySettingsAction} onSuccess={() => router.refresh()} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Main currency" htmlFor="ms-currency" hint="Totals, budgets and charts are shown in it.">
          <Select id="ms-currency" name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {CURRENCY_LABEL[c]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={`Monthly income (${currency})`} htmlFor="ms-income" hint="What you expect to earn in a usual month.">
          <Input id="ms-income" name="monthlyIncome" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={s.monthlyIncome ?? ""} />
          <FieldError name="monthlyIncome" />
        </Field>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Budget method</legend>
        <div className="grid gap-1.5 sm:grid-cols-3">
          {BUDGET_METHODS.map((m) => (
            <label key={m} className="cursor-pointer">
              <input type="radio" name="method" value={m} checked={method === m} onChange={() => setMethod(m)} className="peer sr-only" />
              <span className="block rounded-lg border border-border px-3 py-2 text-sm peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:font-medium peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                {BUDGET_METHOD_LABEL[m]}
              </span>
            </label>
          ))}
        </div>
        {method === "custom" ? (
          <div className="mt-2 grid grid-cols-3 gap-2">
            {BUDGET_BUCKETS.map((b) => (
              <Field key={b} label={`${BUDGET_BUCKET_LABEL[b]} %`} htmlFor={`ms-${b}`}>
                <Input id={`ms-${b}`} name={b} type="number" min={0} max={100} defaultValue={s.customSplit?.[b] ?? (b === "needs" ? 50 : b === "wants" ? 30 : 20)} />
              </Field>
            ))}
            <div className="col-span-3">
              <FieldError name="needs" />
            </div>
          </div>
        ) : split ? (
          <p className="mt-2 text-sm text-muted">
            {BUDGET_BUCKETS.map((b) => `${split[b]}% ${BUDGET_BUCKET_LABEL[b].toLowerCase()}`).join(" · ")}
          </p>
        ) : null}
      </fieldset>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="carryOver" defaultChecked={s.carryOver} className="mt-0.5" />
        <span>
          <span className="font-medium">Carry unused budget into next month</span>
          <span className="block text-muted">What&apos;s left of a category&apos;s limit is added to the next month&apos;s.</span>
        </span>
      </label>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Exchange rates</legend>
        <p className="mb-2 text-xs text-muted">How much one unit of each currency is worth in {currency}. Amounts in a currency without a rate are listed but not added to totals.</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {CURRENCIES.filter((c) => c !== currency).map((c) => (
            <Field key={c} label={`1 ${c} =`} htmlFor={`rate-${c}`}>
              <Input id={`rate-${c}`} name={`rate_${c}`} type="number" min={0} step="any" inputMode="decimal" defaultValue={s.rates[c] ?? ""} placeholder={currency} />
            </Field>
          ))}
        </div>
      </fieldset>
      <div className="flex justify-end">
        <SubmitButton>Save settings</SubmitButton>
      </div>
    </ActionForm>
  );
}

// ---------------------------------------------------------------- budgets

/** A category's monthly limit, edited in place and saved on blur or Enter. */
export function BudgetLimitInput({ categoryId, month, value, currency, label }: { categoryId: string; month: string; value: number | null; currency: string; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const last = useRef(value === null ? "" : String(value));
  const save = (raw: string) => {
    if (raw === last.current) return;
    start(async () => {
      const r = await setBudgetLimitAction({ categoryId, month, amount: raw === "" ? null : raw });
      if (!r.ok) setError(r.error);
      else {
        setError(null);
        last.current = raw;
        router.refresh();
      }
    });
  };
  return (
    <div className="w-32">
      <div className="relative">
        <Input
          type="number"
          min={0}
          step="1"
          inputMode="decimal"
          defaultValue={value ?? ""}
          placeholder="No limit"
          aria-label={`Monthly limit for ${label} (${currency})`}
          className={cn("h-8 pr-11 text-right tabular-nums", pending && "opacity-60")}
          onBlur={(e) => save(e.currentTarget.value.trim())}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              save(e.currentTarget.value.trim());
            }
          }}
        />
        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs text-muted">{currency}</span>
      </div>
      {error ? <p className="mt-0.5 text-xs text-danger">{error}</p> : null}
    </div>
  );
}

export function ApplyMethodButton({ month, disabled }: { month: string; disabled?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        size="sm"
        disabled={pending || disabled}
        onClick={() =>
          start(async () => {
            const r = await applyBudgetMethodAction(month);
            setMsg(r.ok ? (r.message ?? null) : r.error);
            router.refresh();
          })
        }
        title="Split your monthly income across categories by the method, weighted by what you spent in the last three months"
      >
        <Sparkles size={14} aria-hidden /> {pending ? "Filling in…" : "Fill limits from my plan"}
      </Button>
      {msg ? (
        <p role="status" className="text-xs text-muted">
          {msg}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- savings goals

export type SavingsValues = {
  id?: string;
  name: string;
  emoji: string;
  color: HabitColor;
  currency: string;
  targetAmount: number | null;
  savedAmount: number;
  targetDate: string | null;
  monthlyContribution: number | null;
  priority: SavingsPriority;
  notes: string;
  linked: boolean;
};

const SAVINGS_IDEAS = [
  { name: "Emergency fund", emoji: "🛟" },
  { name: "New laptop", emoji: "💻" },
  { name: "Start a business", emoji: "🚀" },
  { name: "Travel", emoji: "✈️" },
  { name: "Pay off debt", emoji: "🧾" },
  { name: "New furniture", emoji: "🛋️" },
];
const SAVINGS_EMOJIS = ["🐷", "🛟", "💻", "🚀", "✈️", "🧾", "🛋️", "🏠", "🚗", "🎓", "💍", "👶", "📱", "🎁", "🏖️", "💰"] as const;

function SavingsForm({ v, onDone }: { v: SavingsValues; onDone: () => void }) {
  const action = saveSavingsGoalAction.bind(null, v.id ?? null) as (p: unknown, fd: FormData) => Promise<ActionResult>;
  const [name, setName] = useState(v.name);
  const [emoji, setEmoji] = useState(v.emoji);
  return (
    <ActionForm action={action} onSuccess={onDone} className="space-y-3">
      {!v.id ? (
        <div className="flex flex-wrap gap-1.5" aria-label="Ideas">
          {SAVINGS_IDEAS.map((i) => (
            <button key={i.name} type="button" className="rounded-full border border-border px-2.5 py-1 text-xs hover:bg-surface-2" onClick={() => (setName(i.name), setEmoji(i.emoji))}>
              {i.emoji} {i.name}
            </button>
          ))}
        </div>
      ) : null}
      <Field label="Goal name" htmlFor="sg-name">
        <Input id="sg-name" name="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Buy a laptop" />
        <FieldError name="name" />
      </Field>
      <div className="grid grid-cols-[1fr_1fr_6.5rem] gap-2">
        <Field label="Target" htmlFor="sg-target">
          <Input id="sg-target" name="targetAmount" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={v.targetAmount ?? ""} required />
          <FieldError name="targetAmount" />
        </Field>
        <Field label="Saved so far" htmlFor="sg-saved">
          <Input id="sg-saved" name="savedAmount" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={v.savedAmount || ""} placeholder="0" />
        </Field>
        <Field label="Currency" htmlFor="sg-cur">
          <CurrencySelect id="sg-cur" value={v.currency} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Target date" htmlFor="sg-date">
          <Input id="sg-date" name="targetDate" type="date" defaultValue={v.targetDate ?? ""} />
        </Field>
        <Field label="Monthly contribution" htmlFor="sg-monthly">
          <Input id="sg-monthly" name="monthlyContribution" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={v.monthlyContribution ?? ""} />
        </Field>
        <Field label="Priority" htmlFor="sg-prio">
          <Select id="sg-prio" name="priority" defaultValue={v.priority}>
            {SAVINGS_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p[0]!.toUpperCase() + p.slice(1)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <LookPicker key={emoji} emojis={SAVINGS_EMOJIS.includes(emoji as never) ? SAVINGS_EMOJIS : [emoji, ...SAVINGS_EMOJIS]} emoji={emoji} color={v.color} />
      <Field label="Notes" htmlFor="sg-notes">
        <Textarea id="sg-notes" name="notes" rows={2} defaultValue={v.notes} maxLength={2000} />
      </Field>
      <label className="flex items-start gap-2 rounded-lg bg-surface-2 p-3 text-sm">
        <input type="checkbox" name="linkGoal" defaultChecked={v.linked} className="mt-0.5" />
        <span>
          <span className="font-medium">Track it in my Goal Hierarchy</span>
          <span className="block text-muted">Adds a yearly finance goal that follows the saved amount, so you can break it into quarterly, monthly and weekly steps.</span>
        </span>
      </label>
      <div className="flex justify-end">
        <SubmitButton>{v.id ? "Save" : "Add savings goal"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function SavingsGoalButton({ v, currency, label }: { v?: SavingsValues; currency: string; label?: string }) {
  const d = useDialog();
  return (
    <>
      {v ? (
        <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${v.name}`}>
          <Pencil size={14} aria-hidden />
        </Button>
      ) : (
        <Button variant="primary" onClick={() => d.setOpen(true)}>
          <Plus size={15} aria-hidden /> {label ?? "New savings goal"}
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={v ? "Edit savings goal" : "New savings goal"}>
        <SavingsForm
          v={v ?? { name: "", emoji: "🐷", color: "green", currency, targetAmount: null, savedAmount: 0, targetDate: null, monthlyContribution: null, priority: "medium", notes: "", linked: true }}
          onDone={d.done}
        />
      </Dialog>
    </>
  );
}

export function ContributeButton({ id, name, currency, today, suggested }: { id: string; name: string; currency: string; today: string; suggested: number | null }) {
  const d = useDialog();
  const btn = useRef<HTMLButtonElement>(null);
  const action = contributeAction.bind(null, id) as (p: unknown, fd: FormData) => Promise<ActionResult<{ completed: boolean }>>;
  return (
    <>
      <Button size="sm" onClick={() => d.setOpen(true)} ref={btn}>
        <Plus size={14} aria-hidden /> Add money
      </Button>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={`Add to ${name}`}>
        <ActionForm
          action={action as (p: unknown, fd: FormData) => Promise<ActionResult>}
          onSuccess={(st) => {
            if (st?.ok) celebrate(btn.current, { big: Boolean((st.data as { completed?: boolean } | undefined)?.completed), message: (st.data as { completed?: boolean } | undefined)?.completed ? "Goal reached!" : undefined });
            d.done();
          }}
          className="space-y-3"
        >
          <div role="radiogroup" aria-label="Direction" className="flex gap-3 text-sm">
            <label className="flex items-center gap-1.5">
              <input type="radio" name="direction" value="in" defaultChecked /> Put money in
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" name="direction" value="out" /> Take money out
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label={`Amount (${currency})`} htmlFor="c-amount">
              <Input id="c-amount" name="amount" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={suggested ?? ""} required autoFocus />
              <FieldError name="amount" />
            </Field>
            <Field label="Date" htmlFor="c-date">
              <Input id="c-date" name="date" type="date" defaultValue={today} required />
            </Field>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="record" defaultChecked className="mt-0.5" />
            <span>
              Record it as a &quot;Savings&quot; expense
              <span className="block text-xs text-muted">So this month&apos;s balance shows the money set aside.</span>
            </span>
          </label>
          <div className="flex justify-end">
            <SubmitButton>Save</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

export function SavingsGoalMenu({ id, name, archived }: { id: string; name: string; archived: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <>
      <Button variant="ghost" size="sm" disabled={pending} aria-label={archived ? `Restore ${name}` : `Archive ${name}`} onClick={() => start(async () => (await archiveSavingsGoalAction(id, !archived), router.refresh()))}>
        {archived ? <ArchiveRestore size={14} aria-hidden /> : <Archive size={14} aria-hidden />}
      </Button>
      <ConfirmButton title={`Delete “${name}”?`} description="Its transactions stay in your history. A linked goal in your Goal Hierarchy stays too." onConfirm={async () => (await deleteSavingsGoalAction(id), router.refresh())}>
        <Trash2 size={14} aria-label={`Delete ${name}`} />
      </ConfirmButton>
    </>
  );
}

// ---------------------------------------------------------------- bills

export type BillValues = {
  id?: string;
  name: string;
  emoji: string;
  amount: number | null;
  currency: string;
  categoryId: string | null;
  repeatUnit: RepeatUnit;
  repeatEvery: number;
  weekdays: number[];
  monthDay: number | null;
  startDate: string;
  endDate: string | null;
  remindDaysBefore: number | null;
  paymentMethod: PaymentMethod | null;
  notes: string;
};

const BILL_IDEAS = [
  { name: "Rent", emoji: "🏠", cat: "rent" },
  { name: "Internet", emoji: "🌐", cat: "utilities" },
  { name: "Electricity", emoji: "💡", cat: "utilities" },
  { name: "Water", emoji: "💧", cat: "utilities" },
  { name: "Gym membership", emoji: "💪", cat: "health and fitness" },
  { name: "Phone plan", emoji: "📱", cat: "utilities" },
  { name: "Streaming", emoji: "🎬", cat: "entertainment" },
];
const BILL_EMOJIS = ["🧾", "🏠", "🌐", "💡", "💧", "💪", "📱", "🎬", "🎵", "☁️", "🚗", "🛡️", "🎓", "🩺", "🔥", "📦"];

function BillForm({ v, categories, onDone }: { v: BillValues; categories: CategoryOpt[]; onDone: () => void }) {
  const action = saveBillAction.bind(null, v.id ?? null) as (p: unknown, fd: FormData) => Promise<ActionResult>;
  const [name, setName] = useState(v.name);
  const [emoji, setEmoji] = useState(v.emoji);
  const [categoryId, setCategoryId] = useState(v.categoryId);
  const expense = categories.filter((c) => c.kind === "expense");
  return (
    <ActionForm action={action} onSuccess={onDone} className="space-y-3">
      {!v.id ? (
        <div className="flex flex-wrap gap-1.5" aria-label="Common bills">
          {BILL_IDEAS.map((i) => (
            <button
              key={i.name}
              type="button"
              className="rounded-full border border-border px-2.5 py-1 text-xs hover:bg-surface-2"
              onClick={() => {
                setName(i.name);
                setEmoji(i.emoji);
                setCategoryId(expense.find((c) => c.name.toLowerCase() === i.cat)?.id ?? categoryId);
              }}
            >
              {i.emoji} {i.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="grid grid-cols-[3rem_1fr] items-end gap-2">
        <Field label="Icon" htmlFor="bill-emoji">
          <Select id="bill-emoji" name="emoji" value={emoji} onChange={(e) => setEmoji(e.target.value)} className="px-1 text-lg">
            {(BILL_EMOJIS.includes(emoji) ? BILL_EMOJIS : [emoji, ...BILL_EMOJIS]).map((e) => (
              <option key={e} value={e}>
                {e}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Name" htmlFor="bill-name">
          <Input id="bill-name" name="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Internet" />
        </Field>
      </div>
      <FieldError name="name" />
      <div className="grid grid-cols-[1fr_6.5rem] gap-2">
        <Field label="Amount" htmlFor="bill-amount">
          <Input id="bill-amount" name="amount" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={v.amount ?? ""} required />
          <FieldError name="amount" />
        </Field>
        <Field label="Currency" htmlFor="bill-cur">
          <CurrencySelect id="bill-cur" value={v.currency} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Category" htmlFor="bill-cat">
          <Select id="bill-cat" name="categoryId" value={categoryId ?? ""} onChange={(e) => setCategoryId(e.target.value || null)}>
            {expense.map((c) => (
              <option key={c.id} value={c.id}>
                {c.emoji} {c.name}
              </option>
            ))}
            <option value="">No category</option>
          </Select>
        </Field>
        <Field label="Paid by" htmlFor="bill-pay">
          <PaymentSelect id="bill-pay" value={v.paymentMethod} />
        </Field>
      </div>
      <RepeatPicker value={{ unit: v.repeatUnit, every: v.repeatEvery, weekdays: v.weekdays, monthDay: v.monthDay, start: v.startDate, end: v.endDate }} />
      <FieldError name="repeatEvery" />
      <FieldError name="endDate" />
      <Field label="Remind me" htmlFor="bill-remind">
        <Select id="bill-remind" name="remindDaysBefore" defaultValue={v.remindDaysBefore === null ? "" : String(v.remindDaysBefore)}>
          <option value="">No reminder</option>
          <option value="0">On the due date</option>
          <option value="1">1 day before</option>
          <option value="2">2 days before</option>
          <option value="3">3 days before</option>
          <option value="7">A week before</option>
        </Select>
      </Field>
      <Field label="Notes" htmlFor="bill-notes">
        <Textarea id="bill-notes" name="notes" rows={2} defaultValue={v.notes} maxLength={2000} />
      </Field>
      <div className="flex justify-end">
        <SubmitButton>{v.id ? "Save" : "Add bill"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function BillButton({ v, categories, currency, today }: { v?: BillValues; categories: CategoryOpt[]; currency: string; today: string }) {
  const d = useDialog();
  return (
    <>
      {v ? (
        <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${v.name}`}>
          <Pencil size={14} aria-hidden />
        </Button>
      ) : (
        <Button variant="primary" onClick={() => d.setOpen(true)}>
          <Plus size={15} aria-hidden /> New bill
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={v ? "Edit bill" : "New recurring bill"}>
        <BillForm
          v={v ?? { name: "", emoji: "🧾", amount: null, currency, categoryId: null, repeatUnit: "month", repeatEvery: 1, weekdays: [], monthDay: null, startDate: today, endDate: null, remindDaysBefore: 2, paymentMethod: null, notes: "" }}
          categories={categories}
          onDone={d.done}
        />
      </Dialog>
    </>
  );
}

export function PayBillButton({ id, name, amount, currency, today, paymentMethod }: { id: string; name: string; amount: number; currency: string; today: string; paymentMethod: PaymentMethod | null }) {
  const d = useDialog();
  const btn = useRef<HTMLButtonElement>(null);
  const action = payBillAction.bind(null, id) as (p: unknown, fd: FormData) => Promise<ActionResult>;
  return (
    <>
      <Button size="sm" onClick={() => d.setOpen(true)} ref={btn}>
        <Check size={14} aria-hidden /> Mark paid
      </Button>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={`Pay ${name}`}>
        <ActionForm
          action={action}
          onSuccess={() => {
            celebrate(btn.current, { message: "Paid!" });
            d.done();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-2">
            <Field label={`Amount paid (${currency})`} htmlFor="pay-amount">
              <Input id="pay-amount" name="amount" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={amount} required autoFocus />
              <FieldError name="amount" />
            </Field>
            <Field label="Paid on" htmlFor="pay-date">
              <Input id="pay-date" name="date" type="date" defaultValue={today} required />
            </Field>
          </div>
          <Field label="Payment method" htmlFor="pay-method">
            <PaymentSelect id="pay-method" value={paymentMethod} />
          </Field>
          <p className="text-xs text-muted">This records an expense and moves the bill on to its next due date.</p>
          <div className="flex justify-end">
            <SubmitButton>Mark paid</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

export function BillMenu({ id, name, archived }: { id: string; name: string; archived: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <>
      {!archived ? (
        <Button variant="ghost" size="sm" disabled={pending} title="Skip this time" aria-label={`Skip ${name} this time`} onClick={() => start(async () => (await skipBillAction(id), router.refresh()))}>
          <SkipForward size={14} aria-hidden />
        </Button>
      ) : null}
      <Button variant="ghost" size="sm" disabled={pending} title={archived ? "Restore" : "Stop this bill"} aria-label={archived ? `Restore ${name}` : `Stop ${name}`} onClick={() => start(async () => (await archiveBillAction(id, !archived), router.refresh()))}>
        {archived ? <ArchiveRestore size={14} aria-hidden /> : <Archive size={14} aria-hidden />}
      </Button>
      <ConfirmButton title={`Delete “${name}”?`} description="Payments already recorded stay in your transactions." onConfirm={async () => (await deleteBillAction(id), router.refresh())}>
        <Trash2 size={14} aria-label={`Delete ${name}`} />
      </ConfirmButton>
    </>
  );
}
