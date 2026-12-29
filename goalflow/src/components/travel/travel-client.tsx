"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, Check, Copy, ListChecks, LogOut, Pencil, PiggyBank, Plus, Receipt, RotateCcw, Trash2, UserPlus, X } from "lucide-react";
import { Button, Field, Input, Select, Textarea, cn } from "@/components/ui";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { ConfirmButton, Dialog } from "@/components/ui/dialog";
import { celebrate } from "@/components/ui/celebrate";
import {
  BOOKING_KINDS,
  BOOKING_KIND_LABEL,
  CURRENCIES,
  DESTINATION_STATUSES,
  DESTINATION_STATUS_LABEL,
  DOC_KINDS,
  DOC_KIND_LABEL,
  PACK_CATEGORIES,
  PACK_CATEGORY_LABEL,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABEL,
  TRAVEL_EMOJIS,
  type DestinationStatus,
  type TripItemKind,
} from "@/lib/constants";
import type { ActionResult } from "@/lib/validation/common";
import * as A from "@/server/actions/travel";

type FormAction = (p: unknown, fd: FormData) => Promise<ActionResult | null>;

function useDialog() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  return { open, setOpen, done: () => (setOpen(false), router.refresh()) };
}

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

function EmojiSelect({ value, id }: { value: string; id: string }) {
  return (
    <Select id={id} name="emoji" defaultValue={value} className="px-1 text-lg">
      {TRAVEL_EMOJIS.map((e) => (
        <option key={e}>{e}</option>
      ))}
    </Select>
  );
}

function CurrencySelect({ value, id, name = "currency" }: { value: string; id: string; name?: string }) {
  return (
    <Select id={id} name={name} defaultValue={value}>
      {CURRENCIES.map((c) => (
        <option key={c}>{c}</option>
      ))}
    </Select>
  );
}

function SharedBox({ canShare, checked, owner }: { canShare: boolean; checked: boolean; owner: boolean }) {
  if (!canShare) return null;
  return (
    <label className={cn("flex items-start gap-2 text-sm", !owner && "opacity-60")}>
      <input type="checkbox" name="shared" defaultChecked={checked} disabled={!owner} className="mt-0.5" />
      <span>
        Share with my household
        <span className="block text-xs text-muted">{owner ? "Everyone in your household can see and plan it with you." : "Only the person who added it can change this."}</span>
      </span>
    </label>
  );
}

// ---------------------------------------------------------------- destinations

export type DestinationValues = {
  id?: string;
  name: string;
  country: string;
  emoji: string;
  imageUrl: string | null;
  status: DestinationStatus;
  bestTime: string;
  estimatedCost: number | null;
  currency: string;
  notes: string;
  visitedOn: string | null;
  shared: boolean;
  owner: boolean;
};

export function DestinationButton({ v, currency, canShare, label }: { v?: DestinationValues; currency: string; canShare: boolean; label?: string }) {
  const d = useDialog();
  const x: DestinationValues = v ?? { name: "", country: "", emoji: "🏝️", imageUrl: null, status: "dream", bestTime: "", estimatedCost: null, currency, notes: "", visitedOn: null, shared: canShare, owner: true };
  const action = A.saveDestinationAction.bind(null, v?.id ?? null) as FormAction;
  const [status, setStatus] = useState(x.status);
  return (
    <>
      {v ? (
        <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${v.name}`}>
          <Pencil size={14} aria-hidden />
        </Button>
      ) : (
        <Button variant="primary" onClick={() => d.setOpen(true)}>
          <Plus size={15} aria-hidden /> {label ?? "Add destination"}
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={v ? "Edit destination" : "Add a destination"}>
        <ActionForm action={action} onSuccess={d.done} className="space-y-3">
          <div className="grid grid-cols-[4rem_1fr] gap-2">
            <Field label="Icon" htmlFor="ds-emoji">
              <EmojiSelect id="ds-emoji" value={x.emoji} />
            </Field>
            <Field label="Place" htmlFor="ds-name">
              <Input id="ds-name" name="name" defaultValue={x.name} required maxLength={120} autoFocus placeholder="Lalibela" />
              <FieldError name="name" />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Country" htmlFor="ds-country">
              <Input id="ds-country" name="country" defaultValue={x.country} maxLength={80} placeholder="Ethiopia" />
            </Field>
            <Field label="Status" htmlFor="ds-status">
              <Select id="ds-status" name="status" value={status} onChange={(e) => setStatus(e.target.value as DestinationStatus)}>
                {DESTINATION_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {DESTINATION_STATUS_LABEL[s].label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {status === "visited" ? (
            <Field label="Visited on" htmlFor="ds-visited">
              <Input id="ds-visited" name="visitedOn" type="date" defaultValue={x.visitedOn ?? ""} />
            </Field>
          ) : null}
          <Field label="Picture" htmlFor="ds-img" hint="Paste a link to a photo (https://…). Without one, the card uses the icon.">
            <Input id="ds-img" name="imageUrl" type="url" defaultValue={x.imageUrl ?? ""} placeholder="https://…" maxLength={1000} />
            <FieldError name="imageUrl" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_6rem]">
            <Field label="Best time to go" htmlFor="ds-best">
              <Input id="ds-best" name="bestTime" defaultValue={x.bestTime} maxLength={80} placeholder="October to March" />
            </Field>
            <Field label="Rough cost" htmlFor="ds-cost">
              <Input id="ds-cost" name="estimatedCost" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={x.estimatedCost ?? ""} />
              <FieldError name="estimatedCost" />
            </Field>
            <Field label="Currency" htmlFor="ds-cur">
              <CurrencySelect id="ds-cur" value={x.currency} />
            </Field>
          </div>
          <Field label="Notes" htmlFor="ds-notes">
            <Textarea id="ds-notes" name="notes" rows={2} defaultValue={x.notes} maxLength={2000} placeholder="Why you want to go, what to see…" />
          </Field>
          <SharedBox canShare={canShare} checked={x.shared} owner={x.owner} />
          <div className="flex justify-end">
            <SubmitButton>{v ? "Save" : "Add"}</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

export function DestinationStatusSelect({ id, name, value }: { id: string; name: string; value: DestinationStatus }) {
  const { pending, act } = useAct();
  return (
    <Select aria-label={`Status of ${name}`} className="h-8 w-28 text-xs" value={value} disabled={pending} onChange={(e) => act(() => A.setDestinationStatusAction(id, e.target.value))}>
      {DESTINATION_STATUSES.map((s) => (
        <option key={s} value={s}>
          {DESTINATION_STATUS_LABEL[s].label}
        </option>
      ))}
    </Select>
  );
}

export function DeleteDestinationButton({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  return (
    <ConfirmButton title={`Delete “${name}”?`} description="Trips you planned there stay." onConfirm={async () => (await A.deleteDestinationAction(id), router.refresh())}>
      <Trash2 size={14} aria-label={`Delete ${name}`} />
    </ConfirmButton>
  );
}

/** Starts a savings goal in Money & Budgeting for a destination or trip. */
export function SaveForButton({ kind, id, name, currency, amount, byDate, size = "sm" }: { kind: "destination" | "trip"; id: string; name: string; currency: string; amount: number | null; byDate?: string | null; size?: "sm" | "md" }) {
  const d = useDialog();
  const action = A.startSavingAction.bind(null, kind, id) as FormAction;
  return (
    <>
      <Button size={size} onClick={() => d.setOpen(true)}>
        <PiggyBank size={14} aria-hidden /> Start saving
      </Button>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={`Save for ${name}`}>
        <ActionForm action={action} onSuccess={d.done} className="space-y-3">
          <p className="text-sm text-muted">This makes a savings goal in Money & Budgeting, with how much to put aside each month.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`Amount (${currency})`} htmlFor="sv-amount">
              <Input id="sv-amount" name="amount" type="number" min={1} step="0.01" inputMode="decimal" defaultValue={amount ?? ""} required autoFocus />
              <FieldError name="amount" />
            </Field>
            <Field label="Ready by" htmlFor="sv-date">
              <Input id="sv-date" name="byDate" type="date" defaultValue={byDate ?? ""} />
            </Field>
          </div>
          <div className="flex justify-end">
            <SubmitButton>Create savings goal</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- trips

export type TripValues = {
  id?: string;
  title: string;
  emoji: string;
  destinationId: string | null;
  startDate: string;
  endDate: string;
  travelers: number;
  currency: string;
  budget: number | null;
  notes: string;
  shared: boolean;
  owner: boolean;
};

export function TripButton({ v, destinations, canShare, today, currency, label, variant = "primary" }: { v?: Partial<TripValues>; destinations: { id: string; name: string; emoji: string }[]; canShare: boolean; today: string; currency: string; label?: string; variant?: "primary" | "secondary" | "ghost" }) {
  const d = useDialog();
  const router = useRouter();
  const editing = Boolean(v?.id);
  const x: TripValues = { title: "", emoji: "✈️", destinationId: null, startDate: today, endDate: today, travelers: 1, currency, budget: null, notes: "", shared: canShare, owner: true, ...v };
  const action = A.saveTripAction.bind(null, v?.id ?? null) as FormAction;
  const [start, setStart] = useState(x.startDate);
  return (
    <>
      {editing ? (
        <Button size="sm" onClick={() => d.setOpen(true)}>
          <Pencil size={14} aria-hidden /> Edit
        </Button>
      ) : (
        <Button variant={variant} size={variant === "ghost" ? "sm" : "md"} onClick={() => d.setOpen(true)}>
          <Plus size={15} aria-hidden /> {label ?? "Plan a trip"}
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={editing ? "Edit trip" : "Plan a trip"}>
        <ActionForm
          action={action}
          onSuccess={(r) => {
            d.setOpen(false);
            const newId = r?.ok && (r.data as { id?: string } | undefined)?.id;
            if (!editing && newId) router.push(`/lifestyle/travel/trips/${newId}`);
            else router.refresh();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-[4rem_1fr] gap-2">
            <Field label="Icon" htmlFor="tr-emoji">
              <EmojiSelect id="tr-emoji" value={x.emoji} />
            </Field>
            <Field label="Trip name" htmlFor="tr-title">
              <Input id="tr-title" name="title" defaultValue={x.title} required maxLength={120} autoFocus placeholder="Easter in Lalibela" />
              <FieldError name="title" />
            </Field>
          </div>
          {destinations.length ? (
            <Field label="Destination" htmlFor="tr-dest">
              <Select id="tr-dest" name="destinationId" defaultValue={x.destinationId ?? ""}>
                <option value="">None</option>
                {destinations.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.emoji} {ds.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_6rem]">
            <Field label="From" htmlFor="tr-start">
              <Input id="tr-start" name="startDate" type="date" value={start} onChange={(e) => setStart(e.target.value)} required />
            </Field>
            <Field label="To" htmlFor="tr-end">
              <Input id="tr-end" name="endDate" type="date" defaultValue={x.endDate} min={start} required />
              <FieldError name="endDate" />
            </Field>
            <Field label="People" htmlFor="tr-people">
              <Input id="tr-people" name="travelers" type="number" min={1} max={50} defaultValue={x.travelers} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
            <Field label="Budget" htmlFor="tr-budget" hint="Spending on the trip is tracked against this.">
              <Input id="tr-budget" name="budget" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={x.budget ?? ""} />
              <FieldError name="budget" />
            </Field>
            <Field label="Currency" htmlFor="tr-cur">
              <CurrencySelect id="tr-cur" value={x.currency} />
            </Field>
          </div>
          <Field label="Notes" htmlFor="tr-notes">
            <Textarea id="tr-notes" name="notes" rows={2} defaultValue={x.notes} maxLength={2000} />
          </Field>
          <SharedBox canShare={canShare} checked={x.shared} owner={x.owner} />
          {!editing ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="packing" defaultChecked /> Start with a basic packing list
            </label>
          ) : null}
          <div className="flex justify-end">
            <SubmitButton>{editing ? "Save" : "Create trip"}</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

export function CancelTripButton({ id, cancelled }: { id: string; cancelled: boolean }) {
  const { pending, act } = useAct();
  return (
    <Button size="sm" variant="ghost" disabled={pending} onClick={() => act(() => A.cancelTripAction(id, !cancelled))}>
      {cancelled ? <RotateCcw size={14} aria-hidden /> : <Ban size={14} aria-hidden />} {cancelled ? "Restore trip" : "Cancel trip"}
    </Button>
  );
}

export function DeleteTripButton({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  return (
    <ConfirmButton title={`Delete “${title}”?`} description="Its plans, packing list and documents go too. Expenses stay in Money & Budgeting." onConfirm={async () => (await A.deleteTripAction(id), router.push("/lifestyle/travel/trips"))}>
      <Trash2 size={14} aria-label={`Delete ${title}`} />
    </ConfirmButton>
  );
}

// ---------------------------------------------------------------- trip items

export type ItemValues = { id?: string; kind: TripItemKind; title: string; category: string; date: string | null; time: string | null; location: string; cost: number | null; expiresOn: string | null; done: boolean; notes: string };

const KIND_TITLE: Record<TripItemKind, { add: string; edit: string; name: string; placeholder: string }> = {
  plan: { add: "Add to the plan", edit: "Edit plan", name: "What", placeholder: "Visit the rock-hewn churches" },
  pack: { add: "Add to pack", edit: "Edit item", name: "Item", placeholder: "Sun hat" },
  doc: { add: "Add a document", edit: "Edit document", name: "Document", placeholder: "Passport" },
  booking: { add: "Add a booking", edit: "Edit booking", name: "Booking", placeholder: "Flight to Lalibela" },
};

export function TripItemButton({ tripId, kind, v, trip, currency, defaultDate, label }: { tripId: string; kind: TripItemKind; v?: ItemValues; trip: { startDate: string; endDate: string }; currency: string; defaultDate?: string; label?: string }) {
  const d = useDialog();
  const action = A.saveTripItemAction.bind(null, tripId, v?.id ?? null) as FormAction;
  const x: ItemValues = v ?? { kind, title: "", category: kind === "pack" ? "clothes" : kind === "doc" ? "passport" : kind === "booking" ? "stay" : "other", date: kind === "plan" ? (defaultDate ?? trip.startDate) : null, time: null, location: "", cost: null, expiresOn: null, done: false, notes: "" };
  const t = KIND_TITLE[kind];
  const cats = kind === "pack" ? PACK_CATEGORIES.map((c) => [c, PACK_CATEGORY_LABEL[c]] as const) : kind === "doc" ? DOC_KINDS.map((c) => [c, DOC_KIND_LABEL[c]] as const) : kind === "booking" ? BOOKING_KINDS.map((c) => [c, BOOKING_KIND_LABEL[c]] as const) : null;
  return (
    <>
      {v ? (
        <Button variant="ghost" size="sm" onClick={() => d.setOpen(true)} aria-label={`Edit ${v.title}`}>
          <Pencil size={14} aria-hidden />
        </Button>
      ) : (
        <Button size="sm" onClick={() => d.setOpen(true)}>
          <Plus size={14} aria-hidden /> {label ?? t.add}
        </Button>
      )}
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title={v ? t.edit : t.add}>
        <ActionForm action={action} onSuccess={d.done} className="space-y-3">
          <input type="hidden" name="kind" value={kind} />
          {x.done ? <input type="hidden" name="done" value="on" /> : null}
          <Field label={t.name} htmlFor="ti-title">
            <Input id="ti-title" name="title" defaultValue={x.title} required maxLength={160} autoFocus placeholder={t.placeholder} />
            <FieldError name="title" />
          </Field>
          {cats ? (
            <Field label="Kind" htmlFor="ti-cat">
              <Select id="ti-cat" name="category" defaultValue={x.category}>
                {cats.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          {kind === "plan" || kind === "booking" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={kind === "plan" ? "Day" : "Date"} htmlFor="ti-date">
                <Input id="ti-date" name="date" type="date" defaultValue={x.date ?? ""} min={kind === "plan" ? trip.startDate : undefined} max={kind === "plan" ? trip.endDate : undefined} required={kind === "plan"} />
                <FieldError name="date" />
              </Field>
              <Field label="Time" htmlFor="ti-time">
                <Input id="ti-time" name="time" type="time" defaultValue={x.time ?? ""} />
              </Field>
            </div>
          ) : null}
          {kind === "plan" || kind === "booking" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Where" htmlFor="ti-loc">
                <Input id="ti-loc" name="location" defaultValue={x.location} maxLength={200} />
              </Field>
              <Field label={`Cost (${currency})`} htmlFor="ti-cost" hint="Counts as planned spending.">
                <Input id="ti-cost" name="cost" type="number" min={0} step="0.01" inputMode="decimal" defaultValue={x.cost ?? ""} />
              </Field>
            </div>
          ) : null}
          {kind === "doc" ? (
            <Field label="Expires on" htmlFor="ti-exp" hint="GoalFlow warns you if it runs out too soon. Passports often need 6 months left after you return.">
              <Input id="ti-exp" name="expiresOn" type="date" defaultValue={x.expiresOn ?? ""} />
            </Field>
          ) : null}
          <Field label={kind === "booking" || kind === "doc" ? "Reference or notes" : "Notes"} htmlFor="ti-notes">
            <Input id="ti-notes" name="notes" defaultValue={x.notes} maxLength={1000} />
          </Field>
          <div className="flex justify-end">
            <SubmitButton>{v ? "Save" : "Add"}</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

export function ItemTick({ id, title, done, verb = "Done" }: { id: string; title: string; done: boolean; verb?: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const { pending, act } = useAct();
  return (
    <button
      ref={ref}
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`${verb}: ${title}`}
      disabled={pending}
      onClick={() => act(() => A.setTripItemDoneAction(id, !done))}
      className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded-md border-2 transition-colors", done ? "pop-green goal-fill border-transparent text-white" : "border-border hover:border-[var(--pop-green)]", pending && "opacity-50")}
    >
      {done ? <Check size={13} strokeWidth={3} aria-hidden /> : null}
    </button>
  );
}

export function DeleteItemButton({ id, title }: { id: string; title: string }) {
  const { pending, act } = useAct();
  return (
    <Button variant="ghost" size="sm" disabled={pending} onClick={() => act(() => A.deleteTripItemAction(id))} aria-label={`Remove ${title}`}>
      <Trash2 size={14} aria-hidden />
    </Button>
  );
}

export function PackingPresetButton({ tripId }: { tripId: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  const { pending, act } = useAct();
  return (
    <Button ref={ref} size="sm" disabled={pending} onClick={() => act(() => A.addPackingPresetAction(tripId), (r) => r.ok && celebrate(ref.current))}>
      <ListChecks size={14} aria-hidden /> Basic packing list
    </Button>
  );
}

export function TripExpenseButton({ tripId, currency, today }: { tripId: string; currency: string; today: string }) {
  const d = useDialog();
  const action = A.addTripExpenseAction.bind(null, tripId) as FormAction;
  return (
    <>
      <Button size="sm" variant="primary" onClick={() => d.setOpen(true)}>
        <Receipt size={14} aria-hidden /> Add expense
      </Button>
      <Dialog open={d.open} onClose={() => d.setOpen(false)} title="Trip expense">
        <ActionForm action={action} onSuccess={d.done} className="space-y-3">
          <p className="text-sm text-muted">Recorded in your Money & Budgeting under Travel, and counted against this trip&apos;s budget.</p>
          <Field label="What was it?" htmlFor="te-title">
            <Input id="te-title" name="title" required maxLength={120} autoFocus placeholder="Hotel, 2 nights" />
            <FieldError name="title" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-[1fr_6rem_1fr]">
            <Field label="Amount" htmlFor="te-amount">
              <Input id="te-amount" name="amount" type="number" min={0.01} step="0.01" inputMode="decimal" required />
              <FieldError name="amount" />
            </Field>
            <Field label="Currency" htmlFor="te-cur">
              <CurrencySelect id="te-cur" value={currency} />
            </Field>
            <Field label="Date" htmlFor="te-date">
              <Input id="te-date" name="date" type="date" defaultValue={today} required />
            </Field>
          </div>
          <Field label="Paid with" htmlFor="te-pay">
            <Select id="te-pay" name="paymentMethod" defaultValue="">
              <option value="">Not set</option>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABEL[m]}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end">
            <SubmitButton>Add expense</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- travel friends

export function TripInviteBox({ tripId, origin, title }: { tripId: string; origin: string; title: string }) {
  const { pending, error, act } = useAct();
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      {link ? (
        <div className="flex gap-2">
          <Input readOnly value={link} aria-label="Trip invite link" onFocus={(e) => e.currentTarget.select()} />
          <Button
            onClick={async () => {
              try {
                if (navigator.share) await navigator.share({ title: `Join “${title}” on GoalFlow`, url: link });
                else await navigator.clipboard.writeText(link);
                setCopied(true);
              } catch {}
            }}
          >
            <Copy size={14} aria-hidden /> {copied ? "Copied" : "Share"}
          </Button>
        </div>
      ) : (
        <Button disabled={pending} onClick={() => act(() => A.createTripInviteAction(tripId), (r) => r.ok && setLink(`${origin}/lifestyle/travel/join/${(r.data as { token: string }).token}`))}>
          <UserPlus size={15} aria-hidden /> {pending ? "Making a link…" : "Invite friends"}
        </Button>
      )}
      <p className="text-xs text-muted">Friends with the link can join this trip for 14 days. They see its plans, packing, documents and shared costs, not your household or anything else of yours.</p>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <button type="button" className="text-xs text-muted underline" onClick={() => act(() => A.revokeTripInvitesAction(tripId), () => setLink(null))}>
        Stop invite links for this trip
      </button>
    </div>
  );
}

export function RemoveFriendButton({ tripId, userId, name }: { tripId: string; userId: string; name: string }) {
  const router = useRouter();
  return (
    <ConfirmButton title={`Remove ${name} from the trip?`} description="They stop seeing this trip. Their expenses stay in their own budget." confirmLabel="Remove" onConfirm={async () => (await A.removeTripFriendAction(tripId, userId), router.refresh())}>
      <X size={14} aria-label={`Remove ${name}`} />
    </ConfirmButton>
  );
}

export function LeaveTripButton({ tripId }: { tripId: string }) {
  const router = useRouter();
  return (
    <ConfirmButton title="Leave this trip?" description="You'll stop seeing it. Your expenses stay in your own Money & Budgeting." confirmLabel="Leave" onConfirm={async () => (await A.leaveTripAction(tripId), router.push("/lifestyle/travel/trips"))}>
      <LogOut size={14} aria-hidden /> Leave trip
    </ConfirmButton>
  );
}

export function JoinTripButton({ token }: { token: string }) {
  const router = useRouter();
  const { pending, error, act } = useAct();
  return (
    <div className="space-y-2">
      <Button variant="primary" disabled={pending} onClick={() => act(() => A.acceptTripInviteAction(token), (r) => r.ok && (celebrate(), router.push(`/lifestyle/travel/trips/${(r.data as { tripId: string }).tripId}`)))}>
        {pending ? "Joining…" : "Join this trip"}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
