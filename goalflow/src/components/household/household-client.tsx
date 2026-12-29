"use client";

import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, Check, Copy, Flame, LogOut, Minus, Pencil, Plus, RotateCcw, ShoppingCart, SkipForward, Sparkles, Trash2, Users } from "lucide-react";
import { Button, Field, Input, Select, Textarea, cn } from "@/components/ui";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { ConfirmButton, Dialog } from "@/components/ui/dialog";
import { celebrate } from "@/components/ui/celebrate";
import { RepeatPicker } from "@/components/lifestyle/pickers";
import {
  CHORE_CATEGORIES,
  CHORE_CATEGORY_LABEL,
  CHORE_PRESETS,
  CURRENCIES,
  HABIT_COLORS,
  PRIORITY3,
  REPEAT_UNITS,
  SHOP_CATEGORIES,
  SHOP_CATEGORY_LABEL,
  type ChoreCategory,
  type HabitColor,
  type Priority3,
  type RepeatUnit,
  type ShopCategory,
} from "@/lib/constants";
import { describeRepeat } from "@/lib/domain/repeat";
import type { ActionResult } from "@/lib/validation/common";
import * as A from "@/server/actions/household";

export type { Person } from "./person-dot";
import { PersonDot, type Person } from "./person-dot";
export { PersonDot };
export { ChoreCheck } from "./chore-check";

type FormAction = (p: unknown, fd: FormData) => Promise<ActionResult | null>;

function useDialog() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return { open, setOpen, done: () => (setOpen(false), router.refresh()) };
}

/** Runs a server action from a button with a pending state and a refresh afterwards. */
function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const act = (fn: () => Promise<ActionResult<unknown>>, after?: (r: ActionResult<unknown>) => void) =>
    start(async () => {
      const r = await fn();
      setError(r.ok ? null : r.error);
      after?.(r);
      router.refresh();
    });
  return { pending, error, act };
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);


// ---------------------------------------------------------------- setup and settings

export type HouseholdValues = { name: string; size: number; currency: string; budgetTotal: number | null; budgetGroceries: number | null; budgetCleaning: number | null; budgetMaintenance: number | null };

function HouseholdFields({ v, budgets = true }: { v: HouseholdValues; budgets?: boolean }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem_8rem]">
        <Field label="Name" htmlFor="hh-name">
          <Input id="hh-name" name="name" defaultValue={v.name} required maxLength={80} />
          <FieldError name="name" />
        </Field>
        <Field label="People living there" htmlFor="hh-size">
          <Input id="hh-size" name="size" type="number" min={1} max={50} defaultValue={v.size} />
        </Field>
        <Field label="Currency" htmlFor="hh-cur">
          <Select id="hh-cur" name="currency" defaultValue={v.currency}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
      </div>
      {budgets ? (
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Monthly household budget</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(
              [
                ["budgetTotal", "Total"],
                ["budgetGroceries", "Groceries"],
                ["budgetCleaning", "Cleaning & supplies"],
                ["budgetMaintenance", "Maintenance & home"],
              ] as const
            ).map(([k, label]) => (
              <Field key={k} label={label} htmlFor={`hh-${k}`}>
                <Input id={`hh-${k}`} name={k} type="number" min={0} step="0.01" inputMode="decimal" defaultValue={v[k] ?? ""} placeholder="No limit" />
              </Field>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">Everyone in the household gets an alert when spending passes one of these in a month.</p>
        </fieldset>
      ) : null}
    </>
  );
}

export function SetupHousehold({ currency }: { currency: string }) {
  const router = useRouter();
  return (
    <ActionForm action={A.createHouseholdAction} onSuccess={() => router.refresh()} className="space-y-4">
      <HouseholdFields v={{ name: "Our home", size: 2, currency, budgetTotal: null, budgetGroceries: null, budgetCleaning: null, budgetMaintenance: null }} budgets={false} />
      <SubmitButton>Create my household</SubmitButton>
    </ActionForm>
  );
}

export function HouseholdSettingsForm({ v }: { v: HouseholdValues }) {
  const router = useRouter();
  return (
    <ActionForm action={A.updateHouseholdAction} onSuccess={() => router.refresh()} className="space-y-4">
      <HouseholdFields v={v} />
      <div className="flex justify-end">
        <SubmitButton>Save</SubmitButton>
      </div>
    </ActionForm>
  );
}

// ---------------------------------------------------------------- people and invites

export function PersonButton({ p }: { p?: Person }) {
  const d = useDialog();
  const action = A.savePersonAction.bind(null, p?.id ?? null) as FormAction;
  const [color, setColor] = useState<HabitColor>(p?.color ?? "sky");
  return (
    <>
      {p ? (
        <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${p.name}`}>
          <Pencil size={14} aria-hidden />
        </Button>
      ) : (
        <Button size="sm" onClick={() => d.setOpen(true)}>
          <Plus size={14} aria-hidden /> Add someone without an account
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={p ? "Edit person" : "Add a person"}>
        <ActionForm action={action} onSuccess={d.done} className="space-y-3">
          <Field label="Name" htmlFor="p-name" hint={p ? undefined : "For a child or anyone you give chores to who doesn't use GoalFlow."}>
            <Input id="p-name" name="name" defaultValue={p?.name ?? ""} required maxLength={60} autoFocus />
            <FieldError name="name" />
          </Field>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">Colour</legend>
            <div className="flex flex-wrap gap-1.5">
              {HABIT_COLORS.map((c) => (
                <label key={c} className="cursor-pointer">
                  <input type="radio" name="color" value={c} checked={color === c} onChange={() => setColor(c)} className="peer sr-only" aria-label={c} />
                  <span className={cn("goal-fill block size-7 rounded-full ring-offset-2 ring-offset-surface peer-checked:ring-2 peer-checked:ring-fg/70 peer-focus-visible:ring-2 peer-focus-visible:ring-accent", `pop-${c}`)} />
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex justify-end">
            <SubmitButton>{p ? "Save" : "Add"}</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

export function RemovePersonButton({ p }: { p: Person }) {
  const router = useRouter();
  return (
    <ConfirmButton title={`Remove ${p.name}?`} description="Their chores become anyone's. Done chores keep their name." confirmLabel="Remove" onConfirm={async () => (await A.removePersonAction(p.id), router.refresh())}>
      <Trash2 size={14} aria-label={`Remove ${p.name}`} />
    </ConfirmButton>
  );
}

export function InviteBox({ origin }: { origin: string }) {
  const { pending, error, act } = useAct();
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      {link ? (
        <div className="flex gap-2">
          <Input readOnly value={link} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
          <Button
            onClick={async () => {
              try {
                if (navigator.share) await navigator.share({ title: "Join our household on GoalFlow", url: link });
                else await navigator.clipboard.writeText(link);
                setCopied(true);
              } catch {}
            }}
          >
            <Copy size={14} aria-hidden /> {copied ? "Copied" : "Share"}
          </Button>
        </div>
      ) : (
        <Button variant="primary" disabled={pending} onClick={() => act(() => A.createInviteAction(), (r) => r.ok && setLink(`${origin}/lifestyle/household/join/${(r.data as { token: string }).token}`))}>
          <Users size={15} aria-hidden /> {pending ? "Making a link…" : "Create an invite link"}
        </Button>
      )}
      <p className="text-xs text-muted">Anyone with the link can join for 7 days, up to 5 people. Partners, family and roommates then share chores, lists, inventory and spending with you.</p>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <button type="button" className="text-xs text-muted underline" onClick={() => act(() => A.revokeInvitesAction(), () => setLink(null))}>
        Stop all invite links
      </button>
    </div>
  );
}

export function LeaveButton({ alone }: { alone: boolean }) {
  const router = useRouter();
  return (
    <ConfirmButton
      title={alone ? "Delete your household?" : "Leave this household?"}
      description={alone ? "You're the only one in it, so its chores, lists and inventory are deleted." : "You'll stop seeing its chores, lists and inventory. If you own it, it passes to the next person."}
      confirmLabel={alone ? "Delete" : "Leave"}
      onConfirm={async () => (await A.leaveHouseholdAction(), router.refresh())}
    >
      <LogOut size={14} aria-hidden /> {alone ? "Delete household" : "Leave household"}
    </ConfirmButton>
  );
}

export function JoinButton({ token }: { token: string }) {
  const router = useRouter();
  const { pending, error, act } = useAct();
  return (
    <div className="space-y-2">
      <Button variant="primary" disabled={pending} onClick={() => act(() => A.acceptInviteAction(token), (r) => r.ok && router.push("/lifestyle/household"))}>
        {pending ? "Joining…" : "Join this household"}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- chores

export type ChoreValues = {
  id?: string;
  title: string;
  description: string;
  category: ChoreCategory;
  priority: Priority3;
  estimatedMinutes: number | null;
  startDate: string;
  dueTime: string | null;
  repeatUnit: RepeatUnit | null;
  repeatEvery: number;
  weekdays: number[];
  monthDay: number | null;
  endDate: string | null;
  assigneeId: string | null;
  remind: boolean;
  notes: string;
};

function ChoreForm({ v, people, onDone }: { v: ChoreValues; people: Person[]; onDone: () => void }) {
  const action = A.saveChoreAction.bind(null, v.id ?? null) as FormAction;
  return (
    <ActionForm action={action} onSuccess={onDone} className="space-y-3">
      <Field label="Chore" htmlFor="ch-title">
        <Input id="ch-title" name="title" defaultValue={v.title} required maxLength={120} autoFocus placeholder="Clean the bathroom" />
        <FieldError name="title" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Category" htmlFor="ch-cat">
          <Select id="ch-cat" name="category" defaultValue={v.category}>
            {CHORE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CHORE_CATEGORY_LABEL[c].emoji} {CHORE_CATEGORY_LABEL[c].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Who does it" htmlFor="ch-who">
          <Select id="ch-who" name="assigneeId" defaultValue={v.assigneeId ?? ""}>
            <option value="">Anyone</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.me ? " (me)" : ""}
              </option>
            ))}
          </Select>
          <FieldError name="assigneeId" />
        </Field>
        <Field label="Priority" htmlFor="ch-prio">
          <Select id="ch-prio" name="priority" defaultValue={v.priority}>
            {PRIORITY3.map((p) => (
              <option key={p} value={p}>
                {cap(p)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <RepeatPicker allowOnce startLabel="Starts on" value={{ once: !v.repeatUnit, unit: v.repeatUnit ?? "week", every: v.repeatEvery, weekdays: v.weekdays, monthDay: v.monthDay, start: v.startDate, end: v.endDate }} />
      <FieldError name="repeatEvery" />
      <FieldError name="endDate" />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Takes about (minutes)" htmlFor="ch-min">
          <Input id="ch-min" name="estimatedMinutes" type="number" min={1} max={1440} defaultValue={v.estimatedMinutes ?? ""} />
          <FieldError name="estimatedMinutes" />
        </Field>
        <Field label="Done by (time)" htmlFor="ch-time">
          <Input id="ch-time" name="dueTime" type="time" defaultValue={v.dueTime ?? ""} />
        </Field>
        <label className="flex items-center gap-2 pt-6 text-sm">
          <input type="checkbox" name="remind" defaultChecked={v.remind} /> Remind on the day
        </label>
      </div>
      <Field label="Description" htmlFor="ch-desc">
        <Textarea id="ch-desc" name="description" rows={2} defaultValue={v.description} maxLength={2000} />
      </Field>
      <Field label="Notes" htmlFor="ch-notes">
        <Textarea id="ch-notes" name="notes" rows={2} defaultValue={v.notes} maxLength={2000} />
      </Field>
      <div className="flex justify-end">
        <SubmitButton>{v.id ? "Save" : "Add chore"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function ChoreButton({ v, people, today, label }: { v?: ChoreValues; people: Person[]; today: string; label?: string }) {
  const d = useDialog();
  return (
    <>
      {v ? (
        <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${v.title}`}>
          <Pencil size={14} aria-hidden />
        </Button>
      ) : (
        <Button variant="primary" onClick={() => d.setOpen(true)}>
          <Plus size={15} aria-hidden /> {label ?? "New chore"}
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={v ? "Edit chore" : "New chore"} wide>
        <ChoreForm
          v={v ?? { title: "", description: "", category: "cleaning", priority: "medium", estimatedMinutes: 20, startDate: today, dueTime: null, repeatUnit: "week", repeatEvery: 1, weekdays: [], monthDay: null, endDate: null, assigneeId: null, remind: false, notes: "" }}
          people={people}
          onDone={d.done}
        />
      </Dialog>
    </>
  );
}

export function PresetChoresButton({ existing }: { existing: string[] }) {
  const d = useDialog();
  const { pending, error, act } = useAct();
  const have = new Set(existing.map((t) => t.toLowerCase()));
  const available = CHORE_PRESETS.filter((p) => !have.has(p.title.toLowerCase()));
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <>
      <Button onClick={() => d.setOpen(true)}>
        <Sparkles size={15} aria-hidden /> Common chores
      </Button>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title="Add common chores" wide>
        <p className="mb-3 text-sm text-muted">Pick what applies to your home. Each starts today with a usual schedule you can change any time.</p>
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {available.map((p) => (
            <li key={p.title}>
              <label className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm", picked.includes(p.title) ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-2")}>
                <input type="checkbox" checked={picked.includes(p.title)} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.title] : x.filter((t) => t !== p.title)))} />
                <span aria-hidden>{CHORE_CATEGORY_LABEL[p.category].emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{p.title}</span>
                  <span className="block text-xs text-muted">
                    {describeRepeat({ unit: p.unit, every: p.every, weekdays: p.weekdays ?? null })} · {p.minutes} min
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" className="text-sm text-accent hover:underline" onClick={() => setPicked(picked.length === available.length ? [] : available.map((p) => p.title))}>
            {picked.length === available.length ? "Clear" : "Pick all"}
          </button>
          <Button variant="primary" disabled={pending || !picked.length} onClick={() => act(() => A.addPresetChoresAction(picked), (r) => r.ok && (setPicked([]), d.setOpen(false)))}>
            {pending ? "Adding…" : `Add ${picked.length || ""} chore${picked.length === 1 ? "" : "s"}`}
          </Button>
        </div>
      </Dialog>
    </>
  );
}


export function ChoreMenu({ id, title, repeating, archived, habit }: { id: string; title: string; repeating: boolean; archived?: boolean; habit?: "tracked" | "can" | null }) {
  const router = useRouter();
  const { pending, act } = useAct();
  return (
    <>
      {habit === "tracked" ? (
        <Link href="/habits" className="inline-flex h-8 items-center rounded-md px-2 pop-orange goal-ink hover:bg-surface-2" title="Tracked as a habit" aria-label={`${title} is tracked as a habit`}>
          <Flame size={14} aria-hidden />
        </Link>
      ) : habit === "can" && !archived ? (
        <Button variant="ghost" size="sm" disabled={pending} title="Track as a habit" aria-label={`Track ${title} as a habit`} onClick={() => act(() => A.trackChoreAsHabitAction(id), (r) => r.ok && celebrate())}>
          <Flame size={14} aria-hidden />
        </Button>
      ) : null}
      <Button variant="ghost" size="sm" disabled={pending} title={archived ? "Restore" : "Pause (archive)"} aria-label={`${archived ? "Restore" : "Archive"} ${title}`} onClick={() => act(() => A.archiveChoreAction(id, !archived))}>
        {archived ? <ArchiveRestore size={14} aria-hidden /> : <Archive size={14} aria-hidden />}
      </Button>
      {repeating ? (
        <Button variant="ghost" size="sm" disabled={pending} title="Skip this time" aria-label={`Skip ${title} this time`} onClick={() => act(() => A.completeChoreAction(id, true))}>
          <SkipForward size={14} aria-hidden />
        </Button>
      ) : null}
      <ConfirmButton title={`Delete “${title}”?`} description="Its history goes too. To stop it for a while, edit it and set an end date instead." onConfirm={async () => (await A.deleteChoreAction(id), router.refresh())}>
        <Trash2 size={14} aria-label={`Delete ${title}`} />
      </ConfirmButton>
    </>
  );
}

export function AssignSelect({ id, title, value, people }: { id: string; title: string; value: string | null; people: Person[] }) {
  const { pending, act } = useAct();
  return (
    <Select aria-label={`Who does ${title}`} className="h-8 w-32 text-xs" value={value ?? ""} disabled={pending} onChange={(e) => act(() => A.assignChoreAction(id, e.target.value || null))}>
      <option value="">Anyone</option>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </Select>
  );
}

export function SplitChoresButton({ people }: { people: Person[] }) {
  const d = useDialog();
  const { pending, error, act } = useAct();
  const [picked, setPicked] = useState(people.map((p) => p.id));
  return (
    <>
      <Button onClick={() => d.setOpen(true)} disabled={people.length < 2} title={people.length < 2 ? "Add or invite someone first" : undefined}>
        <Users size={15} aria-hidden /> Share out fairly
      </Button>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title="Share chores fairly">
        <p className="mb-3 text-sm text-muted">GoalFlow gives each chore to whoever has the least time on chores so far, heaviest first, using each chore&apos;s minutes and how often it repeats. You can still change any of them afterwards.</p>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-sm font-medium">Share between</legend>
          {people.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, p.id] : x.filter((y) => y !== p.id)))} />
              <PersonDot p={p} size="sm" /> {p.name}
            </label>
          ))}
        </fieldset>
        {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
        <div className="mt-4 flex justify-end">
          <Button variant="primary" disabled={pending || !picked.length} onClick={() => act(() => A.splitChoresAction(picked), (r) => r.ok && d.setOpen(false))}>
            {pending ? "Sharing…" : "Share them out"}
          </Button>
        </div>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- shopping

export type ListValues = { id?: string; name: string; emoji: string; shopOn: string | null; isTemplate: boolean; repeatUnit: RepeatUnit | null; repeatEvery: number; weekdays: number[]; monthDay: number | null; startDate: string | null; endDate: string | null };

const LIST_EMOJIS = ["🛒", "🥬", "🥖", "🧽", "🧺", "🧴", "📦", "🏠", "🍳", "🛋️", "🎉", "🍎"];

function ListForm({ v, today, onDone, template, fromList }: { v: ListValues; today: string; onDone: (r: ActionResult | null) => void; template?: boolean; fromList?: string }) {
  const action = (fromList ? A.saveTemplateAction.bind(null, fromList) : A.saveListAction.bind(null, v.id ?? null)) as FormAction;
  const isT = template ?? v.isTemplate;
  return (
    <ActionForm action={action} onSuccess={onDone} className="space-y-3">
      <div className="grid grid-cols-[4rem_1fr] gap-2">
        <Field label="Icon" htmlFor="sl-emoji">
          <Select id="sl-emoji" name="emoji" defaultValue={v.emoji} className="px-1 text-lg">
            {LIST_EMOJIS.map((e) => (
              <option key={e}>{e}</option>
            ))}
          </Select>
        </Field>
        <Field label="Name" htmlFor="sl-name">
          <Input id="sl-name" name="name" defaultValue={v.name} required maxLength={80} autoFocus placeholder={isT ? "Monthly staples" : "Weekend market"} />
          <FieldError name="name" />
        </Field>
      </div>
      {isT ? (
        <>
          <input type="hidden" name="isTemplate" value="on" />
          <RepeatPicker startLabel="First list on" value={{ unit: v.repeatUnit ?? "month", every: v.repeatEvery, weekdays: v.weekdays, monthDay: v.monthDay, start: v.startDate ?? today, end: v.endDate }} />
          <FieldError name="repeatUnit" />
          <p className="text-xs text-muted">A fresh copy of this list appears three days before each shopping day, so it&apos;s ready in time.</p>
        </>
      ) : (
        <Field label="Shopping day" htmlFor="sl-date">
          <Input id="sl-date" name="shopOn" type="date" defaultValue={v.shopOn ?? ""} />
        </Field>
      )}
      <div className="flex justify-end">
        <SubmitButton>{v.id ? "Save" : isT ? "Save template" : "Create list"}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function ListButton({ v, today, template, label }: { v?: ListValues; today: string; template?: boolean; label?: string }) {
  const d = useDialog();
  const router = useRouter();
  return (
    <>
      {v ? (
        <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${v.name}`}>
          <Pencil size={14} aria-hidden />
        </Button>
      ) : (
        <Button variant={template ? "secondary" : "primary"} onClick={() => d.setOpen(true)}>
          <Plus size={15} aria-hidden /> {label ?? (template ? "Repeating list" : "New list")}
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={v ? "Edit list" : template ? "New repeating list" : "New shopping list"}>
        <ListForm
          v={v ?? { name: "", emoji: template ? "📦" : "🛒", shopOn: template ? null : today, isTemplate: Boolean(template), repeatUnit: template ? "month" : null, repeatEvery: 1, weekdays: [], monthDay: null, startDate: today, endDate: null }}
          today={today}
          template={template}
          onDone={(r) => {
            d.setOpen(false);
            const newId = (r?.ok && (r.data as { id?: string } | undefined)?.id) || null;
            if (!v && newId && !template) router.push(`/lifestyle/household/shopping/${newId}`);
            else router.refresh();
          }}
        />
      </Dialog>
    </>
  );
}

export function SaveTemplateButton({ listId, name, emoji, today }: { listId: string; name: string; emoji: string; today: string }) {
  const d = useDialog();
  return (
    <>
      <Button size="sm" onClick={() => d.setOpen(true)}>
        <RotateCcw size={14} aria-hidden /> Repeat this list
      </Button>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title="Make this a repeating list">
        <ListForm v={{ name, emoji, shopOn: null, isTemplate: true, repeatUnit: "month", repeatEvery: 1, weekdays: [], monthDay: null, startDate: today, endDate: null }} today={today} template fromList={listId} onDone={d.done} />
      </Dialog>
    </>
  );
}

export function DeleteListButton({ id, name, after }: { id: string; name: string; after?: string }) {
  const router = useRouter();
  return (
    <ConfirmButton title={`Delete “${name}”?`} description="Its items go too. Any expense it recorded stays in Money & Budgeting." onConfirm={async () => (await A.deleteListAction(id), after ? router.push(after) : router.refresh())}>
      <Trash2 size={14} aria-label={`Delete ${name}`} />
    </ConfirmButton>
  );
}

export type ItemValues = { id?: string; name: string; category: ShopCategory; quantity: number; unit: string; estimatedPrice: number | null; actualPrice: number | null; purchasedOn: string | null; priority: Priority3; notes: string; inventoryId: string | null };

/** Quick add: name, amount and an estimated price on one line; the category is guessed from the last one used. */
export function QuickAddItem({ listId, currency }: { listId: string; currency: string }) {
  const router = useRouter();
  const action = A.saveItemAction.bind(null, listId, null) as FormAction;
  const [cat, setCat] = useState<ShopCategory>("groceries");
  return (
    <ActionForm action={action} resetOnSuccess onSuccess={() => router.refresh()} className="grid gap-2 sm:grid-cols-[1fr_5rem_5rem_7rem_9rem_auto]">
      <Input name="name" placeholder="Add an item, e.g. Teff flour" aria-label="Item" required maxLength={120} />
      <Input name="quantity" type="number" min={0} step="any" defaultValue={1} aria-label="Quantity" />
      <Input name="unit" placeholder="kg" aria-label="Unit" maxLength={20} />
      <Input name="estimatedPrice" type="number" min={0} step="0.01" inputMode="decimal" placeholder={`Price (${currency})`} aria-label={`Estimated price in ${currency}`} />
      <Select name="category" value={cat} onChange={(e) => setCat(e.target.value as ShopCategory)} aria-label="Category">
        {SHOP_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {SHOP_CATEGORY_LABEL[c].emoji} {SHOP_CATEGORY_LABEL[c].label}
          </option>
        ))}
      </Select>
      <SubmitButton pendingText="Adding…">
        <Plus size={15} aria-hidden /> Add
      </SubmitButton>
    </ActionForm>
  );
}

function ItemForm({ listId, v, onDone, inventory }: { listId: string; v: ItemValues & { id: string }; onDone: () => void; inventory: { id: string; name: string }[] }) {
  const action = A.saveItemAction.bind(null, listId, v.id) as FormAction;
  return (
    <ActionForm action={action} onSuccess={onDone} className="space-y-3">
      <Field label="Item" htmlFor="it-name">
        <Input id="it-name" name="name" defaultValue={v.name} required maxLength={120} />
      </Field>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Field label="Quantity" htmlFor="it-q">
          <Input id="it-q" name="quantity" type="number" min={0} step="any" defaultValue={v.quantity} />
        </Field>
        <Field label="Unit" htmlFor="it-u">
          <Input id="it-u" name="unit" defaultValue={v.unit} maxLength={20} />
        </Field>
        <Field label="Estimated price" htmlFor="it-e">
          <Input id="it-e" name="estimatedPrice" type="number" min={0} step="0.01" defaultValue={v.estimatedPrice ?? ""} />
        </Field>
        <Field label="Actual price" htmlFor="it-a">
          <Input id="it-a" name="actualPrice" type="number" min={0} step="0.01" defaultValue={v.actualPrice ?? ""} />
        </Field>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Category" htmlFor="it-c">
          <Select id="it-c" name="category" defaultValue={v.category}>
            {SHOP_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {SHOP_CATEGORY_LABEL[c].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Priority" htmlFor="it-p">
          <Select id="it-p" name="priority" defaultValue={v.priority}>
            {PRIORITY3.map((p) => (
              <option key={p} value={p}>
                {cap(p)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Bought on" htmlFor="it-d">
          <Input id="it-d" name="purchasedOn" type="date" defaultValue={v.purchasedOn ?? ""} />
        </Field>
      </div>
      <Field label="Tops up inventory item" htmlFor="it-inv">
        <Select id="it-inv" name="inventoryId" defaultValue={v.inventoryId ?? ""}>
          <option value="">Match by name</option>
          {inventory.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Notes" htmlFor="it-n">
        <Input id="it-n" name="notes" defaultValue={v.notes} maxLength={500} />
      </Field>
      <div className="flex justify-end">
        <SubmitButton>Save</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function ItemControls({ listId, v, purchased, inventory, locked }: { listId: string; v: ItemValues & { id: string }; purchased: boolean; inventory: { id: string; name: string }[]; locked?: boolean }) {
  const d = useDialog();
  const { pending, act } = useAct();
  return (
    <>
      {!locked ? (
        <>
          <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${v.name}`}>
            <Pencil size={14} aria-hidden />
          </Button>
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => act(() => A.deleteItemAction(v.id))} aria-label={`Remove ${v.name}`}>
            <Trash2 size={14} aria-hidden />
          </Button>
        </>
      ) : null}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title="Edit item">
        <ItemForm listId={listId} v={v} onDone={d.done} inventory={inventory} />
      </Dialog>
      <span className="sr-only">{purchased ? "bought" : "to buy"}</span>
    </>
  );
}

export function ItemCheck({ id, name, purchased, locked }: { id: string; name: string; purchased: boolean; locked?: boolean }) {
  const { pending, act } = useAct();
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={purchased}
      aria-label={name}
      disabled={pending || locked}
      onClick={() => act(() => A.setPurchasedAction(id, !purchased))}
      className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-lg border-2 transition-colors", purchased ? "pop-green goal-fill border-transparent text-white" : "border-border hover:border-[var(--pop-green)]", pending && "opacity-50")}
    >
      {purchased ? <Check size={15} strokeWidth={3} aria-hidden /> : null}
    </button>
  );
}

/** Actual price typed in place after an item is bought. */
export function ActualPrice({ id, value, currency, name }: { id: string; value: number | null; currency: string; name: string }) {
  const { pending, act } = useAct();
  const last = useRef(value === null ? "" : String(value));
  const save = (raw: string) => {
    if (raw === last.current) return;
    last.current = raw;
    act(() => A.setPurchasedAction(id, true, raw === "" ? null : Number(raw)));
  };
  return (
    <Input
      type="number"
      min={0}
      step="0.01"
      inputMode="decimal"
      defaultValue={value ?? ""}
      placeholder="Paid"
      aria-label={`Price paid for ${name} (${currency})`}
      className={cn("h-8 w-24 text-right text-sm tabular-nums", pending && "opacity-60")}
      onBlur={(e) => save(e.currentTarget.value.trim())}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), save(e.currentTarget.value.trim()))}
    />
  );
}

export function CompleteListButton({ id, bought, total, currency, done }: { id: string; bought: number; total: string; currency: string; done: boolean }) {
  const d = useDialog();
  const ref = useRef<HTMLButtonElement>(null);
  const { pending, error, act } = useAct();
  const [record, setRecord] = useState(true);
  if (done)
    return (
      <Button size="sm" disabled={pending} onClick={() => act(() => A.reopenListAction(id))}>
        <RotateCcw size={14} aria-hidden /> Reopen
      </Button>
    );
  return (
    <>
      <Button variant="primary" ref={ref} onClick={() => d.setOpen(true)} disabled={!bought}>
        <ShoppingCart size={15} aria-hidden /> Finish shopping
      </Button>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title="Finish shopping">
        <p className="text-sm">
          {bought} item{bought === 1 ? "" : "s"} bought for <span className="font-semibold">{total}</span>. Bought items top up your inventory.
        </p>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} className="mt-0.5" />
          <span>
            Record it as an expense in my Money & Budgeting
            <span className="block text-xs text-muted">In {currency}, under groceries, utilities or other depending on what was bought.</span>
          </span>
        </label>
        {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
        <div className="mt-4 flex justify-end">
          <Button variant="primary" disabled={pending} onClick={() => act(() => A.completeListAction(id, record), (r) => r.ok && (d.setOpen(false), celebrate(ref.current, { message: "Shopping done!" })))}>
            {pending ? "Saving…" : "Done"}
          </Button>
        </div>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- inventory

export type InventoryValues = { id?: string; name: string; category: ShopCategory; quantity: number; unit: string; minQuantity: number; repeatUnit: RepeatUnit | null; repeatEvery: number; lastPurchased: string | null; estimatedCost: number | null; notes: string };

export function InventoryButton({ v, label }: { v?: InventoryValues; label?: string }) {
  const d = useDialog();
  const action = A.saveInventoryAction.bind(null, v?.id ?? null) as FormAction;
  const x = v ?? { name: "", category: "groceries" as ShopCategory, quantity: 1, unit: "", minQuantity: 1, repeatUnit: null, repeatEvery: 1, lastPurchased: null, estimatedCost: null, notes: "" };
  return (
    <>
      {v ? (
        <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${v.name}`}>
          <Pencil size={14} aria-hidden />
        </Button>
      ) : (
        <Button variant="primary" onClick={() => d.setOpen(true)}>
          <Plus size={15} aria-hidden /> {label ?? "Add item"}
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={v ? "Edit inventory item" : "Add to inventory"}>
        <ActionForm action={action} onSuccess={d.done} className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
            <Field label="Item" htmlFor="inv-name">
              <Input id="inv-name" name="name" defaultValue={x.name} required maxLength={120} autoFocus placeholder="Cooking oil" />
              <FieldError name="name" />
            </Field>
            <Field label="Category" htmlFor="inv-cat">
              <Select id="inv-cat" name="category" defaultValue={x.category}>
                {SHOP_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {SHOP_CATEGORY_LABEL[c].emoji} {SHOP_CATEGORY_LABEL[c].label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Have now" htmlFor="inv-q">
              <Input id="inv-q" name="quantity" type="number" min={0} step="any" defaultValue={x.quantity} />
              <FieldError name="quantity" />
            </Field>
            <Field label="Unit" htmlFor="inv-u">
              <Input id="inv-u" name="unit" defaultValue={x.unit} maxLength={20} placeholder="litres" />
            </Field>
            <Field label="Restock at" htmlFor="inv-min" hint="Alert at or below this">
              <Input id="inv-min" name="minQuantity" type="number" min={0} step="any" defaultValue={x.minQuantity} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Field label="Usually bought every" htmlFor="inv-every">
              <Input id="inv-every" name="repeatEvery" type="number" min={1} max={365} defaultValue={x.repeatEvery} />
            </Field>
            <Field label="Unit of time" htmlFor="inv-unit">
              <Select id="inv-unit" name="repeatUnit" defaultValue={x.repeatUnit ?? ""}>
                <option value="">Not regular</option>
                {REPEAT_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}(s)
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Last bought" htmlFor="inv-last">
              <Input id="inv-last" name="lastPurchased" type="date" defaultValue={x.lastPurchased ?? ""} />
            </Field>
            <Field label="Estimated cost" htmlFor="inv-cost">
              <Input id="inv-cost" name="estimatedCost" type="number" min={0} step="0.01" defaultValue={x.estimatedCost ?? ""} />
            </Field>
          </div>
          <Field label="Notes" htmlFor="inv-notes">
            <Input id="inv-notes" name="notes" defaultValue={x.notes} maxLength={500} />
          </Field>
          <div className="flex justify-end">
            <SubmitButton>{v ? "Save" : "Add"}</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

export function StockStepper({ id, name, quantity, unit }: { id: string; name: string; quantity: number; unit: string }) {
  const { pending, act } = useAct();
  return (
    <div className="inline-flex items-center gap-1">
      <Button variant="ghost" size="sm" disabled={pending || quantity <= 0} onClick={() => act(() => A.adjustInventoryAction(id, -1))} aria-label={`Use one ${name}`}>
        <Minus size={14} aria-hidden />
      </Button>
      <span className="min-w-14 text-center text-sm font-semibold tabular-nums">
        {Math.round(quantity * 100) / 100} <span className="text-xs font-normal text-muted">{unit}</span>
      </span>
      <Button variant="ghost" size="sm" disabled={pending} onClick={() => act(() => A.adjustInventoryAction(id, 1))} aria-label={`Add one ${name}`}>
        <Plus size={14} aria-hidden />
      </Button>
    </div>
  );
}

export function DeleteInventoryButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  return (
    <ConfirmButton title={`Delete “${name}”?`} onConfirm={async () => (await A.deleteInventoryAction(id), router.refresh())}>
      <Trash2 size={14} aria-label={`Delete ${name}`} />
    </ConfirmButton>
  );
}

export function RestockButton({ ids, label = "Add to shopping list", variant = "secondary" }: { ids: string[] | "low"; label?: string; variant?: "primary" | "secondary" }) {
  const router = useRouter();
  const { pending, error, act } = useAct();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      <Button
        size="sm"
        variant={variant}
        disabled={pending}
        onClick={() =>
          act(() => A.restockAction(ids), (r) => {
            if (!r.ok) return;
            const d = r.data as { added: number; listId: string | null };
            setMsg(d.added ? `Added ${d.added}` : "Already on your list");
            if (d.listId && d.added) router.push(`/lifestyle/household/shopping/${d.listId}`);
          })
        }
      >
        <ShoppingCart size={14} aria-hidden /> {pending ? "Adding…" : label}
      </Button>
      {msg || error ? (
        <span role="status" className={cn("text-xs", error ? "text-danger" : "text-muted")}>
          {error ?? msg}
        </span>
      ) : null}
    </span>
  );
}
