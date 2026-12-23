"use client";

import { useOptimistic, useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { ConfirmButton } from "@/components/ui/dialog";
import { cn, Field, Input, Select } from "@/components/ui";
import type { ActionResult } from "@/lib/validation/common";
import { addSharedMilestoneAction, deleteSharedMilestoneAction, toggleSharedMilestoneAction } from "@/server/actions/together";

/** Tick box for one milestone or objective, updated straight away while the server catches up. */
export function MilestoneCheck({ goalId, id, title, done, disabled, lockedReason }: { goalId: string; id: string; title: string; done: boolean; disabled: boolean; lockedReason?: string }) {
  const [pending, start] = useTransition();
  const [shown, setShown] = useOptimistic(done);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
        checked={shown}
        disabled={disabled || pending}
        title={disabled ? lockedReason : undefined}
        aria-label={`${shown ? "Reopen" : "Tick off"} “${title}”`}
        onChange={(e) => {
          const next = e.target.checked;
          setError(null);
          start(async () => {
            setShown(next);
            const r: ActionResult = await toggleSharedMilestoneAction(goalId, id, next);
            if (!r.ok) setError(r.error);
          });
        }}
      />
      {error ? (
        <span role="alert" className="sr-only">
          {error}
        </span>
      ) : null}
    </span>
  );
}

export function DeleteMilestone({ goalId, id, title }: { goalId: string; id: string; title: string }) {
  const [, start] = useTransition();
  return (
    <ConfirmButton title={`Delete “${title}”?`} onConfirm={() => start(async () => void (await deleteSharedMilestoneAction(goalId, id)))}>
      <Trash2 size={14} aria-label={`Delete ${title}`} />
    </ConfirmButton>
  );
}

/** One form for both kinds: a milestone takes a date, an objective takes a month and an optional owner. */
export function AddMilestoneForm({
  goalId,
  months,
  people,
  unit,
  defaultMonth,
  defaultKind = "milestone",
}: {
  goalId: string;
  months: { value: string; label: string }[];
  people: { id: string; name: string }[];
  unit: string;
  defaultMonth: string;
  defaultKind?: "milestone" | "objective";
}) {
  const [kind, setKind] = useState<"milestone" | "objective">(defaultKind);
  return (
    <ActionForm action={addSharedMilestoneAction.bind(null, goalId)} resetOnSuccess className="space-y-3">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">What are you adding?</legend>
        {(
          [
            ["milestone", "Milestone"],
            ["objective", "Monthly objective"],
          ] as const
        ).map(([k, label]) => (
          <label
            key={k}
            className={cn(
              "cursor-pointer rounded-full border px-3 py-1 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
              kind === k ? "border-accent bg-accent-soft font-medium" : "border-border",
            )}
          >
            <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
            {label}
          </label>
        ))}
      </fieldset>
      <Field label={kind === "objective" ? "Objective" : "Milestone"} htmlFor={`ms-title-${goalId}`}>
        <Input id={`ms-title-${goalId}`} name="title" maxLength={200} placeholder={kind === "objective" ? "e.g. Save $500" : "e.g. Halfway there"} />
        <FieldError name="title" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        {kind === "objective" ? (
          <>
            <Field label="Month" htmlFor={`ms-month-${goalId}`}>
              <Select id={`ms-month-${goalId}`} name="month" defaultValue={defaultMonth}>
                {months.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
              <FieldError name="month" />
            </Field>
            <Field label="Whose is it?" htmlFor={`ms-who-${goalId}`}>
              <Select id={`ms-who-${goalId}`} name="assigneeId" defaultValue="">
                <option value="">Everyone together</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <FieldError name="assigneeId" />
            </Field>
            <Field label={`Target${unit ? ` (${unit})` : ""} (optional)`} htmlFor={`ms-target-${goalId}`}>
              <Input id={`ms-target-${goalId}`} name="targetValue" type="number" step="any" min="0" />
              <FieldError name="targetValue" />
            </Field>
          </>
        ) : (
          <Field label="By (optional)" htmlFor={`ms-due-${goalId}`}>
            <Input id={`ms-due-${goalId}`} name="dueDate" type="date" />
          </Field>
        )}
      </div>
      <SubmitButton variant="secondary">{kind === "objective" ? "Add objective" : "Add milestone"}</SubmitButton>
    </ActionForm>
  );
}

/** Actual progress against the straight line from 0% at the start to 100% on the target date. */
export function ProgressVsPlanChart({ points }: { points: { label: string; pct: number; expected: number }[] }) {
  if (points.length < 2) return <p className="text-sm text-muted">The chart fills in as progress is recorded, with a point for every day.</p>;
  return (
    <div className="h-56 w-full" role="img" aria-label={`Progress over time: now ${points.at(-1)!.pct}%, plan ${points.at(-1)!.expected}%`}>
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted)" }} minTickGap={24} />
          <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: "var(--muted)" }} unit="%" />
          <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }} formatter={(v, n) => [`${v}%`, n]} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line name="Progress" type="monotone" dataKey="pct" stroke="var(--series-1)" strokeWidth={2} dot={false} />
          <Line name="Plan" type="linear" dataKey="expected" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
