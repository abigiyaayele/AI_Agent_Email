"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Check, Plus } from "lucide-react";
import { Button, Field, Input, Select, Textarea, cn } from "@/components/ui";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { ConfirmButton, Dialog } from "@/components/ui/dialog";
import { HABIT_FREQUENCIES, HABIT_FREQUENCY_LABEL, type HabitFrequency } from "@/lib/constants";
import type { DayState } from "@/lib/domain/habits";
import { WEEKDAYS } from "@/lib/format";
import type { ActionResult } from "@/lib/validation/common";
import { archiveHabitAction, createHabitAction, deleteHabitAction, setCheckinAction, updateHabitAction } from "@/server/actions/habits";

export type HabitFormValues = {
  title: string;
  description: string;
  frequency: HabitFrequency;
  daysOfWeek: number[];
  timesPerWeek: number;
  startDate: string;
  goalId: string | null;
};

type GoalOpt = { id: string; title: string };

function HabitForm({ action, defaults, goals, submitLabel, onDone }: { action: (prev: unknown, fd: FormData) => Promise<ActionResult | null>; defaults: HabitFormValues; goals: GoalOpt[]; submitLabel: string; onDone: () => void }) {
  const [frequency, setFrequency] = useState<HabitFrequency>(defaults.frequency);
  return (
    <ActionForm action={action} className="space-y-4" onSuccess={onDone}>
      <Field label="Habit" htmlFor="habit-title">
        <Input id="habit-title" name="title" defaultValue={defaults.title} required placeholder="e.g. Read for 20 minutes" />
        <FieldError name="title" />
      </Field>
      <Field label="Notes" htmlFor="habit-description" hint="Optional. Why it matters, or what counts as done.">
        <Textarea id="habit-description" name="description" rows={2} defaultValue={defaults.description} />
      </Field>
      <Field label="How often" htmlFor="habit-frequency">
        <Select id="habit-frequency" name="frequency" value={frequency} onChange={(e) => setFrequency(e.target.value as HabitFrequency)}>
          {HABIT_FREQUENCIES.map((f) => (
            <option key={f} value={f}>
              {HABIT_FREQUENCY_LABEL[f]}
            </option>
          ))}
        </Select>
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
          defaults={{ title: "", description: "", frequency: "daily", daysOfWeek: [1, 2, 3, 4, 5], timesPerWeek: 3, startDate: today, goalId: null }}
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
        <HabitForm action={updateHabitAction.bind(null, habitId)} defaults={defaults} goals={goals} submitLabel="Save" onDone={() => setOpen(false)} />
      </Dialog>
    </>
  );
}

/** Toggle with an optimistic state so a tap feels instant; reverts and explains if the server refuses. */
function useCheckin(habitId: string, initial: boolean) {
  const [done, setDone] = useOptimistic(initial);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const toggle = (date: string) =>
    start(async () => {
      setError(null);
      setDone(!done);
      const res = await setCheckinAction({ habitId, date, done: !done });
      if (!res.ok) setError(res.error);
    });
  return { done, pending, error, toggle };
}

/** The main "done today" control. */
export function CheckButton({ habitId, title, date, done: initial, size = "md" }: { habitId: string; title: string; date: string; done: boolean; size?: "sm" | "md" }) {
  const { done, pending, error, toggle } = useCheckin(habitId, initial);
  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        onClick={() => toggle(date)}
        aria-pressed={done}
        aria-label={done ? `${title}: done today. Select to undo.` : `Mark ${title} done today`}
        disabled={pending}
        className={cn(
          "inline-flex shrink-0 items-center justify-center rounded-full border-2 transition-colors",
          size === "sm" ? "h-8 w-8" : "h-10 w-10",
          done ? "border-ok bg-ok text-white" : "border-border text-transparent hover:border-ok hover:text-ok/60",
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

const STATE_LABEL: Record<DayState, string> = {
  done: "done",
  missed: "missed",
  pending: "not done yet",
  rest: "not scheduled",
  future: "upcoming",
  before_start: "before the habit started",
};

/** One toggleable day cell, used by the 7-day strip and the month calendar. */
export function DayCell({ habitId, date, state, undone, label, today, compact }: { habitId: string; date: string; state: DayState; /** What the day shows when not checked in. */ undone: DayState; label: string; today: string; compact?: boolean }) {
  const { done, pending, error, toggle } = useCheckin(habitId, state === "done");
  const shown: DayState = done ? "done" : undone;
  const editable = date <= today && state !== "before_start";
  return (
    <button
      type="button"
      disabled={!editable || pending}
      onClick={() => toggle(date)}
      aria-pressed={editable ? done : undefined}
      aria-label={`${label}: ${STATE_LABEL[shown]}${editable ? (done ? ". Select to undo." : ". Select to mark done.") : ""}`}
      title={error ?? `${label}: ${STATE_LABEL[shown]}`}
      className={cn(
        "inline-flex items-center justify-center rounded-md text-xs tabular-nums transition-colors disabled:cursor-default",
        compact ? "h-7 w-7" : "aspect-square w-full max-w-11 sm:text-sm",
        shown === "done" && "bg-ok text-white",
        shown === "missed" && "bg-danger-soft text-danger",
        shown === "pending" && "border-2 border-dashed border-ok text-fg",
        shown === "rest" && "bg-surface-2 text-muted",
        (shown === "future" || shown === "before_start") && "text-muted/60",
        editable && shown !== "done" && "hover:ring-2 hover:ring-ok/50",
        error && "ring-2 ring-danger",
      )}
    >
      {compact ? (shown === "done" ? <Check size={14} strokeWidth={3} aria-hidden /> : null) : Number(date.slice(8))}
    </button>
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
