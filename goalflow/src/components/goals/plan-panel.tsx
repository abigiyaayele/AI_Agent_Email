"use client";

import { useState, useTransition } from "react";
import { BookCheck, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { Badge, Button, Field, Input, ProgressBar, Select, cn } from "@/components/ui";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { ConfirmButton } from "@/components/ui/dialog";
import { PRIORITIES } from "@/lib/constants";
import { titleCase } from "@/lib/format";
import type { RecalcResult } from "@/server/services/plan";
import { addItemAction, deleteItemAction, recalculatePlanAction, setItemFinishedAction, setItemProgressAction } from "@/server/actions/goals";

export type PlanItemView = {
  id: string;
  title: string;
  creator: string;
  size: number | null;
  sizeUnit: string;
  startDate: string | null;
  dueDate: string | null;
  priority: string;
  done: number;
  doneSource: "manual" | "tasks";
  finished: boolean;
  datesFixed: boolean;
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const LEVEL_WORD: Record<string, string> = { year: "Yearly", half: "Six months", quarter: "Quarterly", month: "Monthly", week: "Weekly", day: "Daily" };

/**
 * The items of a planned goal (e.g. books). Finishing one is always an explicit choice: reading
 * every planned page or minute shows a hint, but never finishes the book on its own.
 */
export function PlanItems({
  goalId,
  items,
  words,
  canAdd,
  today,
}: {
  goalId: string;
  items: PlanItemView[];
  words: { item: string; size: string; creator: string };
  canAdd: boolean;
  today: string;
}) {
  const [pending, start] = useTransition();
  const finished = items.filter((i) => i.finished).length;
  return (
    <div className="space-y-3">
      {items.length ? (
        <ul className="divide-y divide-border">
          {items.map((it) => {
            const pct = it.size ? Math.min(100, Math.round((it.done / it.size) * 100)) : null;
            const late = !it.finished && it.dueDate && it.dueDate < today;
            return (
              <li key={it.id} className="space-y-1.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className={cn("min-w-0 flex-1 text-sm font-medium", it.finished && "text-muted line-through")}>
                    {it.title}
                    {it.creator ? <span className="font-normal text-muted"> · {it.creator}</span> : null}
                  </p>
                  {it.finished ? <Badge tone="ok">Finished</Badge> : late ? <Badge tone="danger">Behind</Badge> : null}
                  <Button
                    size="sm"
                    variant={it.finished ? "ghost" : "secondary"}
                    disabled={pending}
                    onClick={() => start(() => setItemFinishedAction(it.id, !it.finished))}
                  >
                    {it.finished ? (
                      <>
                        <RotateCcw size={14} /> Reopen
                      </>
                    ) : (
                      <>
                        <BookCheck size={14} /> Mark finished
                      </>
                    )}
                  </Button>
                  <ConfirmButton
                    title={`Remove "${it.title}"?`}
                    description={it.finished ? "It is finished, so it also comes off the goal's count. Its tasks stay in your task list." : "Its tasks stay in your task list."}
                    confirmLabel="Remove"
                    onConfirm={() => deleteItemAction(it.id)}
                  >
                    <Trash2 size={14} aria-label={`Remove ${it.title}`} />
                  </ConfirmButton>
                </div>
                <p className="text-xs text-muted">
                  {it.startDate && it.dueDate ? `Planned ${it.startDate} → ${it.dueDate}` : it.dueDate ? `Due ${it.dueDate}` : "No dates yet"}
                  {it.datesFixed ? " (your dates)" : ""}
                  {it.size ? ` · ${it.size} ${it.sizeUnit || words.size}` : ""}
                </p>
                {!it.finished ? (
                  <div className="flex flex-wrap items-end gap-2">
                    {pct !== null ? (
                      <div className="min-w-40 flex-1">
                        <ProgressBar value={pct} label={`${it.title}: ${it.done} of ${it.size} ${it.sizeUnit || words.size}`} />
                        <p className="mt-0.5 text-xs text-muted">
                          {it.done} of {it.size} {it.sizeUnit || words.size} ({pct}%){it.doneSource === "tasks" ? ", from finished daily tasks" : ""}
                          {pct >= 100 ? ` · all ${it.sizeUnit || words.size} done. Mark it finished when you are.` : ""}
                        </p>
                      </div>
                    ) : null}
                    <ActionForm action={setItemProgressAction.bind(null, it.id)} className="flex items-end gap-2" showMessage={false}>
                      <Field label={`${titleCase(it.sizeUnit || words.size)} done`} htmlFor={`ip-${it.id}`}>
                        <Input id={`ip-${it.id}`} name="progress" type="number" min="0" step="any" defaultValue={it.doneSource === "manual" ? it.done : ""} placeholder={String(it.done)} className="h-8 w-24" />
                        <FieldError name="progress" />
                      </Field>
                      <SubmitButton size="sm" variant="ghost">
                        Save
                      </SubmitButton>
                    </ActionForm>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted">No {words.item}s listed. That&apos;s fine: the plan works without them.</p>
      )}
      <p className="text-xs text-muted">
        {finished} finished. Finishing a {words.item} adds one to the goal and every period goal below it.
      </p>
      {canAdd ? (
        <details className="border-t border-border pt-3">
          <summary className="cursor-pointer text-sm font-medium">Add a {words.item}</summary>
          <ActionForm action={addItemAction.bind(null, goalId)} resetOnSuccess className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_6rem_9rem_7rem_auto] sm:items-end">
            <Field label="Title (optional)" htmlFor="ni-title">
              <Input id="ni-title" name="title" />
              <FieldError name="title" />
            </Field>
            <Field label={words.creator} htmlFor="ni-creator">
              <Input id="ni-creator" name="creator" />
            </Field>
            <Field label={titleCase(words.size)} htmlFor="ni-size">
              <Input id="ni-size" name="size" type="number" min="1" />
              <FieldError name="size" />
            </Field>
            <Field label="Finish by" htmlFor="ni-due">
              <Input id="ni-due" name="dueDate" type="date" />
              <FieldError name="dueDate" />
            </Field>
            <Field label="Priority" htmlFor="ni-pri">
              <Select id="ni-pri" name="priority" defaultValue="medium">
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {titleCase(p)}
                  </option>
                ))}
              </Select>
            </Field>
            <SubmitButton variant="secondary">Add</SubmitButton>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}

type Settings = {
  sessionMinutes: number | null;
  activeDays: number[];
  finishBy: string | null;
  sizePerDay: number | null;
  weeksForMonths: number;
  includeHalves: boolean;
};

/**
 * Recalculate the remaining plan from today: preview first, then apply. Past periods, finished
 * work and finished items are never changed.
 */
export function RecalculatePlan({ goalId, settings, workingDays, words, behind }: { goalId: string; settings: Settings; workingDays: number[]; words: { size: string; minutes: string }; behind: boolean }) {
  const [form, setForm] = useState({
    sessionMinutes: settings.sessionMinutes ? String(settings.sessionMinutes) : "",
    activeDays: settings.activeDays.length ? settings.activeDays : workingDays,
    finishBy: settings.finishBy ?? "",
    sizePerDay: settings.sizePerDay ? String(settings.sizePerDay) : "",
    weeksForMonths: String(settings.weeksForMonths),
    includeHalves: settings.includeHalves,
  });
  const [preview, setPreview] = useState<RecalcResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const changes = () => ({
    sessionMinutes: form.sessionMinutes === "" ? null : Number(form.sessionMinutes),
    activeDays: form.activeDays,
    finishBy: form.finishBy || null,
    sizePerDay: form.sizePerDay === "" ? null : Number(form.sizePerDay),
    weeksForMonths: Number(form.weeksForMonths),
    includeHalves: form.includeHalves,
  });
  const run = (dryRun: boolean) =>
    start(async () => {
      setError(null);
      setMessage(null);
      const res = await recalculatePlanAction(goalId, changes(), dryRun);
      if (!res.ok) {
        setError(res.fieldErrors ? Object.values(res.fieldErrors).join(" ") : res.error);
        return;
      }
      if (dryRun) setPreview(res.data!);
      else {
        setPreview(null);
        const d = res.data!;
        setMessage(`Recalculated: ${d.updated} goals updated, ${d.created} added, ${d.removed} removed, ${d.tasksCreated} daily tasks planned.`);
      }
    });
  const edit = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setPreview(null);
  };
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted">
        {behind ? "You're behind the plan. " : ""}Recalculating spreads what is left over the time that is left, from today, with your progress so far. Finished tasks, finished items, past
        periods and tasks you started or edited are kept.
      </p>
      <fieldset>
        <legend className="mb-1 font-medium">Days</legend>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((d, i) => {
            const on = form.activeDays.includes(i + 1);
            return (
              <label key={d} className={cn("flex cursor-pointer items-center rounded-full border px-3 py-1", on ? "border-accent bg-accent text-accent-fg" : "border-border text-muted")}>
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={(e) => edit({ activeDays: e.target.checked ? [...form.activeDays, i + 1].sort() : form.activeDays.filter((x) => x !== i + 1) })}
                />
                {d}
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={`${words.minutes} (min)`} htmlFor="rc-min">
          <Input id="rc-min" type="number" min="5" max="480" value={form.sessionMinutes} onChange={(e) => edit({ sessionMinutes: e.target.value })} />
        </Field>
        <Field label={`${titleCase(words.size)} per day`} htmlFor="rc-spd">
          <Input id="rc-spd" type="number" min="1" step="any" value={form.sizePerDay} onChange={(e) => edit({ sizePerDay: e.target.value })} />
        </Field>
        <Field label="Finish by" htmlFor="rc-fin">
          <Input id="rc-fin" type="date" value={form.finishBy} onChange={(e) => edit({ finishBy: e.target.value })} />
        </Field>
        <Field label="Weekly goals for" htmlFor="rc-wk">
          <Select id="rc-wk" value={form.weeksForMonths} onChange={(e) => edit({ weeksForMonths: e.target.value })}>
            <option value="0">None</option>
            <option value="1">This month</option>
            <option value="2">2 months</option>
            <option value="3">3 months</option>
          </Select>
        </Field>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={form.includeHalves} onChange={(e) => edit({ includeHalves: e.target.checked })} /> Six-month goals
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={pending} onClick={() => run(true)}>
          <RefreshCw size={14} /> {pending && !preview ? "Working…" : "Preview recalculation"}
        </Button>
        {preview ? (
          <Button size="sm" variant="primary" disabled={pending} onClick={() => run(false)}>
            {pending ? "Saving…" : "Apply"}
          </Button>
        ) : null}
      </div>
      {preview ? (
        <div className="rounded-lg bg-surface-2 p-3" role="status">
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[7rem_1fr]">
            {preview.plan.summary.map((l) => (
              <div key={l.level} className="contents">
                <dt className="font-medium">{LEVEL_WORD[l.level] ?? l.level}</dt>
                <dd className="text-muted">{l.text}</dd>
              </div>
            ))}
          </dl>
          {preview.plan.warnings.length ? (
            <ul className="mt-2 list-disc pl-5 text-warn">
              {preview.plan.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          ) : null}
          <p className="mt-2 text-xs text-muted">
            Would update {preview.updated} goals, add {preview.created}, remove {preview.removed} unused future ones, and replace {preview.tasksRemoved} untouched tasks with {preview.tasksCreated} new ones.
          </p>
        </div>
      ) : null}
      {message ? (
        <p role="status" className="rounded-lg bg-ok-soft p-2">
          {message}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-lg bg-danger-soft p-2 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
