"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Check, Minus, Plus, ShieldCheck, ShieldX } from "lucide-react";
import { Button, Field, Input, Select, Textarea, cn } from "@/components/ui";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { ConfirmButton, Dialog } from "@/components/ui/dialog";
import { HABIT_COLORS, HABIT_EMOJIS, HABIT_FREQUENCIES, HABIT_FREQUENCY_LABEL, HABIT_MEASURES, HABIT_MEASURE_LABEL, type HabitColor, type HabitFrequency, type HabitRoutine, HABIT_ROUTINES, HABIT_ROUTINE_LABEL, type HabitKind, type HabitMeasure } from "@/lib/constants";
import { celebrate } from "@/components/ui/celebrate";
import { formatHabitValue, formatProgress, type DayState } from "@/lib/domain/habits";
import { WEEKDAYS } from "@/lib/format";
import type { ActionResult } from "@/lib/validation/common";
import { archiveHabitAction, createHabitAction, deleteHabitAction, setCheckinAction, updateHabitAction } from "@/server/actions/habits";

export type HabitFormValues = {
  title: string;
  emoji: (typeof HABIT_EMOJIS)[number];
  color: HabitColor;
  routine: HabitRoutine;
  description: string;
  kind: HabitKind;
  measure: HabitMeasure;
  target: number | null;
  unit: string;
  reminderTime: string | null;
  frequency: HabitFrequency;
  daysOfWeek: number[];
  timesPerWeek: number;
  startDate: string;
  goalId: string | null;
};

type GoalOpt = { id: string; title: string };

/** Emoji and colour for a habit: a row of swatches and a grid of emoji, with a live preview. */
function HabitLookPicker({ emoji: initialEmoji, color: initialColor }: { emoji: HabitFormValues["emoji"]; color: HabitColor }) {
  const [emoji, setEmoji] = useState(initialEmoji);
  const [color, setColor] = useState<HabitColor>(initialColor);
  return (
    <div className="flex gap-3">
      <span className={cn("goal-tint pop-in inline-flex size-14 shrink-0 items-center justify-center rounded-2xl text-3xl", `pop-${color}`)} key={`${emoji}-${color}`} aria-hidden>
        {emoji}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Colour</legend>
          <div className="flex flex-wrap gap-1.5">
            {HABIT_COLORS.map((c) => (
              <label key={c} className="cursor-pointer" title={c}>
                <input type="radio" name="color" value={c} checked={color === c} onChange={() => setColor(c)} className="peer sr-only" aria-label={c} />
                <span className={cn("goal-fill block size-7 rounded-full ring-offset-2 ring-offset-surface transition-transform peer-checked:scale-110 peer-checked:ring-2 peer-checked:ring-fg/70 peer-focus-visible:ring-2 peer-focus-visible:ring-accent", `pop-${c}`)} />
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Icon</legend>
          <div className="grid grid-cols-8 gap-1 sm:grid-cols-12">
            {HABIT_EMOJIS.map((e) => (
              <label key={e} className="cursor-pointer">
                <input type="radio" name="emoji" value={e} checked={emoji === e} onChange={() => setEmoji(e)} className="peer sr-only" aria-label={e} />
                <span className={cn("flex aspect-square items-center justify-center rounded-lg text-lg transition-transform hover:scale-110 peer-checked:bg-[color-mix(in_srgb,var(--gc)_18%,transparent)] peer-checked:ring-2 peer-checked:ring-[var(--gc)] peer-focus-visible:ring-2 peer-focus-visible:ring-accent", `pop-${color}`)}>
                  {e}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </div>
  );
}

function HabitForm({ action, defaults, goals, submitLabel, onDone, editing }: { action: (prev: unknown, fd: FormData) => Promise<ActionResult | null>; defaults: HabitFormValues; goals: GoalOpt[]; submitLabel: string; onDone: () => void; editing?: boolean }) {
  const [frequency, setFrequency] = useState<HabitFrequency>(defaults.frequency);
  const [kind, setKind] = useState<HabitKind>(defaults.kind);
  const [measure, setMeasure] = useState<HabitMeasure>(defaults.measure);
  const reshaped = editing && (kind !== defaults.kind || measure !== defaults.measure);
  const quit = kind === "quit";
  return (
    <ActionForm action={action} className="space-y-4" onSuccess={onDone}>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Type</legend>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["build", "Build", "Something to do more of"],
              ["quit", "Quit", "Something to stop or cut back"],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className="cursor-pointer">
              <input
                type="radio"
                name="kind"
                value={value}
                checked={kind === value}
                onChange={() => {
                  setKind(value);
                  if (value === "quit" && frequency === "weekly") setFrequency("daily");
                }}
                className="peer sr-only"
              />
              <span className="block rounded-lg border border-border px-3 py-2 text-sm peer-checked:border-accent peer-checked:bg-accent-soft peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                <span className="block font-medium">{label}</span>
                <span className="block text-xs text-muted">{hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Habit" htmlFor="habit-title">
        <Input id="habit-title" name="title" defaultValue={defaults.title} required placeholder={quit ? "e.g. Late-night snacks" : "e.g. Read for 20 minutes"} />
        <FieldError name="title" />
      </Field>
      <HabitLookPicker emoji={defaults.emoji} color={defaults.color} />
      <Field label="Notes" htmlFor="habit-description" hint="Optional. Why it matters, or what counts as done.">
        <Textarea id="habit-description" name="description" rows={2} defaultValue={defaults.description} />
      </Field>
      <Field label="Track it by" htmlFor="habit-measure">
        <Select id="habit-measure" name="measure" value={measure} onChange={(e) => setMeasure(e.target.value as HabitMeasure)}>
          {HABIT_MEASURES.map((m) => (
            <option key={m} value={m}>
              {quit && m === "check" ? "Slips (log a day when it happens)" : HABIT_MEASURE_LABEL[m]}
            </option>
          ))}
        </Select>
      </Field>
      {measure !== "check" ? (
        <div className="grid grid-cols-2 gap-4">
          <Field
            label={quit ? (measure === "duration" ? "Daily limit (minutes)" : "Daily limit") : measure === "duration" ? "Minutes a day" : "Daily target"}
            htmlFor="habit-target"
            hint={quit ? "Days at or under the limit count as clean. 0 means none at all." : undefined}
          >
            <Input id="habit-target" name="target" type="number" min={quit ? 0 : 0.01} max={100000} step="any" defaultValue={defaults.target ?? ""} required className="w-28" />
            <FieldError name="target" />
          </Field>
          {measure === "amount" ? (
            <Field label="Unit" htmlFor="habit-unit">
              <Input id="habit-unit" name="unit" defaultValue={defaults.unit} maxLength={30} required placeholder={quit ? "e.g. coffees" : "e.g. glasses"} />
              <FieldError name="unit" />
            </Field>
          ) : null}
        </div>
      ) : null}
      <Field label="How often" htmlFor="habit-frequency">
        <Select id="habit-frequency" name="frequency" value={frequency} onChange={(e) => setFrequency(e.target.value as HabitFrequency)}>
          {HABIT_FREQUENCIES.filter((f) => !quit || f !== "weekly").map((f) => (
            <option key={f} value={f}>
              {HABIT_FREQUENCY_LABEL[f]}
            </option>
          ))}
        </Select>
        <FieldError name="frequency" />
      </Field>
      {frequency === "specific_days" ? (
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Days</legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d) => (
              <label key={d.value} className="cursor-pointer">
                <input type="checkbox" name="daysOfWeek[]" value={d.value} defaultChecked={defaults.daysOfWeek.includes(d.value)} className="peer sr-only" />
                <span className="inline-flex h-9 w-11 items-center justify-center rounded-lg border border-border text-sm peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  {d.short}
                </span>
              </label>
            ))}
          </div>
          <FieldError name="daysOfWeek" />
        </fieldset>
      ) : null}
      {frequency === "weekly" ? (
        <Field label="Times per week" htmlFor="habit-times">
          <Input id="habit-times" name="timesPerWeek" type="number" min={1} max={7} defaultValue={defaults.timesPerWeek} className="w-24" />
          <FieldError name="timesPerWeek" />
        </Field>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Start date" htmlFor="habit-start" hint="Streaks and consistency count from here.">
          <Input id="habit-start" name="startDate" type="date" defaultValue={defaults.startDate} required />
          <FieldError name="startDate" />
        </Field>
        <Field label="Supports goal" htmlFor="habit-goal">
          <Select id="habit-goal" name="goalId" defaultValue={defaults.goalId ?? ""}>
            <option value="">None</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </Select>
          <FieldError name="goalId" />
        </Field>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Routine</legend>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {HABIT_ROUTINES.map((r) => (
            <label key={r} className="cursor-pointer">
              <input type="radio" name="routine" value={r} defaultChecked={defaults.routine === r} className="peer sr-only" />
              <span className={cn("flex items-center justify-center gap-1 rounded-lg border border-border px-2 py-2 text-sm peer-checked:border-[var(--gc)] peer-checked:bg-[color-mix(in_srgb,var(--gc)_14%,transparent)] peer-checked:font-medium peer-focus-visible:ring-2 peer-focus-visible:ring-accent", `pop-${HABIT_ROUTINE_LABEL[r].tone}`)}>
                <span aria-hidden>{HABIT_ROUTINE_LABEL[r].emoji}</span> {r === "anytime" ? "Any time" : r[0]!.toUpperCase() + r.slice(1)}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="Daily reminder" htmlFor="habit-reminder" hint={frequency === "specific_days" ? "Sent on the chosen days, unless it's already done." : "Optional. Skipped on days it's already done."}>
        <Input id="habit-reminder" name="reminderTime" type="time" defaultValue={defaults.reminderTime ?? ""} className="w-36" />
        <FieldError name="reminderTime" />
      </Field>
      {reshaped ? (
        <div className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" name="resetLogs" className="mt-1" />
            <span>
              <span className="font-medium">Clear its history.</span> Earlier logs mean something else once the type or tracking changes, so they are removed.
            </span>
          </label>
          <FieldError name="resetLogs" />
        </div>
      ) : null}
      <div className="flex justify-end">
        <SubmitButton>{submitLabel}</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function NewHabitButton({ today, goals, label = "New habit", variant = "primary" }: { today: string; goals: GoalOpt[]; label?: string; variant?: "primary" | "secondary" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} size="sm" onClick={() => setOpen(true)}>
        <Plus size={14} aria-hidden /> {label}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="New habit">
        <HabitForm
          action={createHabitAction}
          defaults={{ title: "", emoji: "✨", color: "orange", routine: "anytime", description: "", kind: "build", measure: "check", target: null, unit: "", reminderTime: null, frequency: "daily", daysOfWeek: [1, 2, 3, 4, 5], timesPerWeek: 3, startDate: today, goalId: null }}
          goals={goals}
          submitLabel="Add habit"
          onDone={() => setOpen(false)}
        />
      </Dialog>
    </>
  );
}

export function EditHabitButton({ habitId, defaults, goals }: { habitId: string; defaults: HabitFormValues; goals: GoalOpt[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Edit
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Edit habit">
        <HabitForm editing action={updateHabitAction.bind(null, habitId)} defaults={defaults} goals={goals} submitLabel="Save" onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}

/** A streak that just reached a badge gets a big burst in the middle of the screen. */
function cheerBadge(res: Awaited<ReturnType<typeof setCheckinAction>>) {
  const b = res.ok ? res.data?.badge : null;
  if (b) celebrate(null, { big: true, message: `${b.emoji} ${b.threshold}-${b.unit} streak! ${b.name}` });
}

/** Toggle with an optimistic state so a tap feels instant; reverts and explains if the server refuses. */
function useCheckin(habitId: string, initial: boolean) {
  const [done, setDone] = useOptimistic(initial);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const toggle = (date: string, from?: Element | null, cheer = true) =>
    start(async () => {
      setError(null);
      if (!done && cheer) celebrate(from);
      setDone(!done);
      const res = await setCheckinAction({ habitId, date, done: !done });
      cheerBadge(res);
      if (!res.ok) setError(res.error);
    });
  return { done, pending, error, toggle };
}

/** The main "done today" control. */
export function CheckButton({ habitId, title, date, done: initial, size = "md", color = "green" }: { habitId: string; title: string; date: string; done: boolean; size?: "sm" | "md"; color?: HabitColor }) {
  const { done, pending, error, toggle } = useCheckin(habitId, initial);
  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={(e) => toggle(date, e.currentTarget)}
        aria-pressed={done}
        aria-label={done ? `${title}: done today. Select to undo.` : `Mark ${title} done today`}
        disabled={pending}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full border-2 transition-all active:scale-90",
          `pop-${color}`,
          size === "sm" ? "h-8 w-8" : "h-10 w-10",
          done ? "goal-fill pop-in border-[var(--gc)] text-white" : "border-border text-transparent hover:border-[var(--gc)] hover:text-[var(--gc)]",
        )}
      >
        <Check size={size === "sm" ? 16 : 20} strokeWidth={3} aria-hidden />
      </button>
      {error ? (
        <p role="alert" className="mt-1 max-w-40 text-center text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** What the logging controls need to know about a habit. */
export type HabitLogInfo = { habitId: string; title: string; kind: HabitKind; measure: HabitMeasure; target: number | null; unit: string; color?: HabitColor };

const QUICK_ADD: Record<"amount" | "duration", number[]> = { amount: [1, 2, 5], duration: [5, 10, 15, 30] };

/** Set a day's total for an amount or time habit: type it, or tap a quick add. */
export function LogDialog({ info, date, dateLabel, value, open, onClose }: { info: HabitLogInfo; date: string; dateLabel: string; value: number | null; open: boolean; onClose: () => void }) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const measure = info.measure === "duration" ? "duration" : "amount";
  const unit = info.measure === "duration" ? "minutes" : info.unit;
  const save = (v: number | null) =>
    start(async () => {
      setError(null);
      const res = await setCheckinAction({ habitId: info.habitId, date, value: v });
      cheerBadge(res);
      if (res.ok) onClose();
      else setError(res.error);
    });
  const n = draft === "" ? 0 : Number(draft);
  return (
    <Dialog open={open} onClose={onClose} title={`Log ${info.title}`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft === "") save(null);
          else if (Number.isFinite(n) && n >= 0) save(n);
          else setError("Enter a number of 0 or more.");
        }}
      >
        <p className="text-sm text-muted">
          {dateLabel}. {info.kind === "quit" ? `Limit: ${formatHabitValue(info, info.target ?? 0)} a day.` : `Target: ${formatHabitValue(info, info.target ?? 0)} a day.`}
        </p>
        <Field label={`Total for the day (${unit})`} htmlFor={`log-${info.habitId}-${date}`}>
          <Input id={`log-${info.habitId}-${date}`} type="number" min={0} max={100000} step="any" inputMode="decimal" value={draft} onChange={(e) => setDraft(e.target.value)} className="w-32" autoFocus />
        </Field>
        <div className="flex flex-wrap gap-1.5" aria-label="Quick add">
          {QUICK_ADD[measure].map((q) => (
            <Button key={q} type="button" size="sm" variant="ghost" onClick={() => setDraft(String(Math.round(((Number(draft) || 0) + q) * 100) / 100))}>
              +{q}
              {info.measure === "duration" ? " min" : ""}
            </Button>
          ))}
          {info.kind === "build" && info.target ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(String(info.target))}>
              Hit target
            </Button>
          ) : null}
        </div>
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-between gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={pending || value === null} onClick={() => save(null)}>
            Clear day
          </Button>
          <Button type="submit" size="sm" variant="primary" disabled={pending}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Round progress control for amount/time habits: "+" adds one unit (amounts) or opens the log (time). */
function AmountControl({ info, date, value, size }: { info: HabitLogInfo; date: string; value: number; size: "sm" | "md" }) {
  const [shown, setShown] = useOptimistic(value);
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = info.target ?? 0;
  const quit = info.kind === "quit";
  const met = quit ? shown <= target : shown >= target;
  const over = quit && !met;
  const pct = quit ? (target ? Math.min(1, shown / target) : shown ? 1 : 0) : target ? Math.min(1, shown / target) : 0;
  const color = over ? "var(--color-danger)" : quit ? "var(--color-warn)" : info.color ? `var(--pop-${info.color})` : met ? "var(--color-ok)" : "var(--color-accent)";
  const step = (delta: number, from?: Element | null) =>
    start(async () => {
      setError(null);
      const next = Math.max(0, shown + delta);
      if (!quit && target && shown < target && next >= target) celebrate(from, { message: "Target hit!" });
      setShown(next);
      const res = await setCheckinAction({ habitId: info.habitId, date, add: delta });
      cheerBadge(res);
      if (!res.ok) setError(res.error);
    });
  const label = `${formatHabitValue(info, shown)} of ${quit ? "at most " : ""}${formatHabitValue(info, target)}`;
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={(e) => (info.measure === "amount" ? step(1, e.currentTarget) : setOpen(true))}
        aria-label={info.measure === "amount" ? `Add 1 ${info.unit} to ${info.title} today (${label})` : `Log time for ${info.title} today (${label})`}
        className={cn("relative inline-flex shrink-0 items-center justify-center rounded-full", size === "sm" ? "h-8 w-8" : "h-10 w-10")}
        style={{ background: `conic-gradient(${color} ${pct * 360}deg, var(--color-border) 0deg)` }}
      >
        <span className={cn("inline-flex items-center justify-center rounded-full bg-surface", size === "sm" ? "h-6 w-6" : "h-8 w-8")}>
          {met && !quit ? <Check size={size === "sm" ? 14 : 18} strokeWidth={3} style={{ color }} aria-hidden /> : <Plus size={size === "sm" ? 14 : 18} aria-hidden />}
        </span>
      </button>
      <div className="flex flex-col">
        <button type="button" onClick={() => setOpen(true)} className={cn("text-left text-xs tabular-nums hover:underline", over ? "text-danger" : "text-muted")} title="Set today's total">
          {formatProgress(info, shown, " / ")}
        </button>
        {info.measure === "amount" && shown > 0 ? (
          <button type="button" disabled={pending} onClick={() => step(-1)} className="inline-flex items-center gap-0.5 text-left text-[11px] text-muted hover:underline" aria-label={`Take 1 ${info.unit} off ${info.title} today`}>
            <Minus size={10} aria-hidden /> undo 1
          </button>
        ) : null}
        {error ? (
          <p role="alert" className="max-w-40 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </div>
      {open ? <LogDialog info={info} date={date} dateLabel="Today" value={value || null} open={open} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** For a habit to quit: shows the day as clean, and logs (or clears) a slip. */
function SlipButton({ info, date, slipped: initial, size }: { info: HabitLogInfo; date: string; slipped: boolean; size: "sm" | "md" }) {
  const [slipped, setSlipped] = useOptimistic(initial);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const toggle = () =>
    start(async () => {
      setError(null);
      setSlipped(!slipped);
      // done true = a clean day; done false = a slip.
      const res = await setCheckinAction({ habitId: info.habitId, date, done: slipped });
      cheerBadge(res);
      if (!res.ok) setError(res.error);
    });
  const Icon = slipped ? ShieldX : ShieldCheck;
  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={toggle}
        aria-pressed={slipped}
        aria-label={slipped ? `${info.title}: slip logged today. Select to clear it.` : `${info.title}: clean today. Select to log a slip.`}
        title={slipped ? "Slip logged. Select to clear it." : "Clean so far. Select to log a slip."}
        disabled={pending}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full border-2 transition-colors",
          size === "sm" ? "h-8 w-8" : "h-10 w-10",
          slipped ? "border-danger bg-danger-soft text-danger" : "border-ok text-ok hover:border-danger hover:text-danger",
        )}
      >
        <Icon size={size === "sm" ? 16 : 20} aria-hidden />
      </button>
      {error ? (
        <p role="alert" className="mt-1 max-w-40 text-center text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Today's control for any habit: a check, a slip toggle, or an amount/time logger. */
export function HabitLogControl({ info, date, done, value, size = "md" }: { info: HabitLogInfo; date: string; /** Today is a good day so far. */ done: boolean; /** Today's total (amount/time habits). */ value: number | null; size?: "sm" | "md" }) {
  if (info.measure !== "check") return <AmountControl info={info} date={date} value={value ?? 0} size={size} />;
  if (info.kind === "quit") return <SlipButton info={info} date={date} slipped={!done} size={size} />;
  return <CheckButton habitId={info.habitId} title={info.title} date={date} done={done} size={size} color={info.color} />;
}

const STATE_LABEL: Record<DayState, string> = {
  done: "done",
  missed: "missed",
  pending: "not done yet",
  rest: "not scheduled",
  future: "upcoming",
  before_start: "before the habit started",
};

/**
 * One day cell, used by the 7-day strip and the month calendar. Check habits toggle on a tap
 * (a check-in, or a slip for habits to quit); amount and time habits open the log for that day.
 */
export function DayCell({
  habitId,
  date,
  state,
  undone,
  label,
  today,
  compact,
  info,
  value,
}: {
  habitId: string;
  date: string;
  state: DayState;
  /** What the day shows when it is not a good day. */
  undone: DayState;
  label: string;
  today: string;
  compact?: boolean;
  info?: HabitLogInfo;
  /** The day's logged total, for amount/time habits. */
  value?: number | null;
}) {
  const { done, pending, error, toggle } = useCheckin(habitId, state === "done");
  const [open, setOpen] = useState(false);
  const measured = Boolean(info && info.measure !== "check");
  const quit = info?.kind === "quit";
  const shown: DayState = measured ? state : done ? "done" : undone;
  const editable = date <= today && state !== "before_start";
  const amount = measured && value != null ? formatHabitValue(info!, value) : null;
  const doneLabel = quit ? "clean" : STATE_LABEL.done;
  const stateLabel = shown === "done" ? doneLabel : quit && shown === "missed" ? (measured ? "over the limit" : "slip logged") : STATE_LABEL[shown];
  const action = measured ? ". Select to log." : quit ? (done ? ". Select to log a slip." : ". Select to clear the slip.") : done ? ". Select to undo." : ". Select to mark done.";
  return (
    <>
      <button
        type="button"
        disabled={!editable || pending}
        onClick={(e) => (measured ? setOpen(true) : toggle(date, e.currentTarget, !quit))}
        aria-pressed={editable && !measured ? done : undefined}
        aria-label={`${label}: ${stateLabel}${amount ? `, ${amount}` : ""}${editable ? action : ""}`}
        title={error ?? `${label}: ${stateLabel}${amount ? ` (${amount})` : ""}`}
        className={cn(
          "inline-flex items-center justify-center rounded-md text-xs tabular-nums transition-colors disabled:cursor-default",
          compact ? "h-7 w-7" : "aspect-square w-full max-w-11 sm:text-sm",
          `pop-${info?.color ?? "green"}`,
          shown === "done" && "goal-fill text-white",
          shown === "missed" && "bg-danger-soft text-danger",
          shown === "pending" && "border-2 border-dashed border-[var(--gc)] text-fg",
          shown === "rest" && "bg-surface-2 text-muted",
          (shown === "future" || shown === "before_start") && "text-muted/60",
          measured && shown !== "done" && value ? "ring-1 ring-inset ring-ok/60" : null,
          editable && shown !== "done" && "hover:ring-2 hover:ring-ok/50",
          error && "ring-2 ring-danger",
        )}
      >
        {compact ? (shown === "done" ? <Check size={14} strokeWidth={3} aria-hidden /> : null) : Number(date.slice(8))}
      </button>
      {open && info ? <LogDialog info={info} date={date} dateLabel={label} value={value ?? null} open={open} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Archive / restore and delete controls for the habit detail page. */
export function HabitActions({ habitId, title, archived }: { habitId: string; title: string; archived: boolean }) {
  const [pending, start] = useTransition();
  return (
    <>
      <Button size="sm" disabled={pending} onClick={() => start(() => archiveHabitAction(habitId, !archived))}>
        {archived ? "Restore" : "Archive"}
      </Button>
      <ConfirmButton
        title={`Delete "${title}"?`}
        description="This removes the habit and its whole check-in history. Archive it instead to keep the history."
        onConfirm={() => deleteHabitAction(habitId)}
      >
        Delete
      </ConfirmButton>
    </>
  );
}
