"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { BookmarkPlus, CheckSquare, Copy, LayoutTemplate, Pencil, Plus, Trash2, X } from "lucide-react";
import { Badge, Button, Field, Input, Select, Textarea, cn } from "@/components/ui";
import { ConfirmButton, Dialog } from "@/components/ui/dialog";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { PRIORITIES, TASK_STATUS_LABEL, TASK_STATUSES } from "@/lib/constants";
import { titleCase } from "@/lib/format";
import { formatMinutes } from "@/lib/domain/timer";
import {
  bulkDeleteAction,
  bulkUpdateAction,
  carryOverAction,
  createTemplateAction,
  deleteTemplateAction,
  duplicateTaskAction,
  saveAsTemplateAction,
  updateTemplateAction,
  createFromTemplateAction,
} from "@/server/actions/tasks";
import type { GoalOption } from "./task-form";
import { TaskRow, type TaskItem } from "./task-list";

// ---------------------------------------------------------------- bulk edit

/**
 * The All Tasks list with a "Select" mode. Selected tasks can be given a status, priority, goal
 * or tags, moved to a day, or deleted, all at once.
 */
export function BulkTaskList({
  items,
  tomorrow,
  goals,
  empty,
}: {
  items: TaskItem[];
  tomorrow: string;
  goals: GoalOption[];
  empty?: React.ReactNode;
}) {
  const router = useRouter();
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tag, setTag] = useState("");
  const [date, setDate] = useState(tomorrow);

  // Forget selections for tasks that are no longer shown (deleted, or filtered out).
  const visible = useMemo(() => new Set(items.map((t) => t.id)), [items]);
  const ids = [...picked].filter((id) => visible.has(id));
  const selectedTags = [...new Set(items.filter((t) => picked.has(t.id)).flatMap((t) => t.tags))].sort();

  const toggle = (id: string, on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const stop = () => {
    setSelecting(false);
    setPicked(new Set());
    setMsg(null);
  };
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) =>
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: (r.ok ? r.message : r.error) ?? "Done." });
      router.refresh();
    });
  const apply = (change: Record<string, unknown>) => run(() => bulkUpdateAction({ ids, ...change }) as Promise<{ ok: boolean; message?: string; error?: string }>);

  if (!items.length) return <>{empty ?? <p className="py-3 text-sm text-muted">Nothing here.</p>}</>;
  const allPicked = ids.length === items.length;
  const none = ids.length === 0;

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {selecting ? (
          <>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={allPicked}
                ref={(el) => {
                  if (el) el.indeterminate = !allPicked && !none;
                }}
                onChange={(e) => setPicked(e.target.checked ? new Set(items.map((t) => t.id)) : new Set())}
              />
              Select all {items.length}
            </label>
            <span className="text-sm text-muted" aria-live="polite">
              {ids.length} selected
            </span>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={stop}>
              <X size={14} /> Done selecting
            </Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelecting(true)}>
            <CheckSquare size={14} /> Select
          </Button>
        )}
      </div>

      {selecting ? (
        <div
          role="toolbar"
          aria-label="Change selected tasks"
          className={cn("sticky top-2 z-10 mb-3 rounded-xl border border-border bg-surface p-2 shadow-sm", pending && "opacity-70")}
        >
          <div className="grid grid-cols-2 gap-2 @3xl:grid-cols-4 @5xl:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.2fr)_minmax(0,1.5fr)_auto]">
            <Select aria-label="Set status of selected tasks" value="" disabled={none || pending} onChange={(e) => e.target.value && apply({ status: e.target.value })}>
              <option value="">Set status…</option>
              {TASK_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {TASK_STATUS_LABEL[s]}
                </option>
              ))}
            </Select>
            <Select aria-label="Set priority of selected tasks" value="" disabled={none || pending} onChange={(e) => e.target.value && apply({ priority: e.target.value })}>
              <option value="">Set priority…</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {titleCase(p)}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Link selected tasks to a goal"
              value=""
              disabled={none || pending}
              onChange={(e) => e.target.value && apply({ goalId: e.target.value === "none" ? null : e.target.value })}
            >
              <option value="">Set goal…</option>
              <option value="none">Unlink from goal</option>
              {goals.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </Select>
            <form
              className="flex gap-1"
              onSubmit={(e) => {
                e.preventDefault();
                if (!tag.trim()) return;
                apply({ addTags: [tag] });
                setTag("");
              }}
            >
              <Input className="min-w-0" value={tag} onChange={(e) => setTag(e.target.value)} placeholder="Add tag" aria-label="Tag to add to selected tasks" disabled={none || pending} />
              <Button type="submit" size="md" className="shrink-0" disabled={none || pending || !tag.trim()} aria-label="Add tag">
                <Plus size={14} />
              </Button>
            </form>
            <div className="col-span-2 flex gap-1 @3xl:col-span-1">
              <Input type="date" className="min-w-0" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Day to move selected tasks to" disabled={none || pending} />
              <Button className="shrink-0" disabled={none || pending || !date} onClick={() => run(() => carryOverAction(ids, date))}>
                Move
              </Button>
            </div>
            <div className="col-span-2 flex justify-end @3xl:col-span-1">
            <ConfirmButton
              size="md"
              title={`Delete ${ids.length} task${ids.length === 1 ? "" : "s"}?`}
              description="This removes the selected tasks with their checklists, subtasks and reminders. Recorded work sessions are kept but unlinked."
              onConfirm={() => run(() => bulkDeleteAction(ids))}
            >
              <Trash2 size={14} /> Delete
            </ConfirmButton>
            </div>
          </div>
          {selectedTags.length ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
              Remove tag:
              {selectedTags.map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={pending}
                  onClick={() => apply({ removeTags: [t] })}
                  className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 hover:border-danger hover:text-danger"
                  aria-label={`Remove tag ${t} from selected tasks`}
                >
                  #{t} <X size={11} />
                </button>
              ))}
            </div>
          ) : null}
          {msg ? (
            <p role={msg.ok ? "status" : "alert"} className={cn("mt-2 text-sm", msg.ok ? "text-ok" : "text-danger")}>
              {msg.text}
            </p>
          ) : null}
        </div>
      ) : null}

      <ul className="divide-y divide-border">
        {items.map((t) => (
          <TaskRow key={t.id} t={t} tomorrow={tomorrow} selection={selecting ? { checked: picked.has(t.id), onChange: (on) => toggle(t.id, on) } : undefined} />
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- duplicate and save as template

export function DuplicateTaskButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={pending}
        title="Copy this task with its tags and checklist, without the start time"
        onClick={() =>
          start(async () => {
            const r = await duplicateTaskAction(id);
            if (r.ok && r.data) router.push(`/tasks/${r.data.id}`);
            else setErr(r.ok ? null : r.error);
          })
        }
      >
        <Copy size={14} /> {pending ? "Copying…" : "Duplicate"}
      </Button>
      {err ? <span className="text-xs text-danger">{err}</span> : null}
    </>
  );
}

export function SaveAsTemplateButton({ id, title }: { id: string; title: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} title="Reuse this task's details, tags and checklist later">
        <BookmarkPlus size={14} /> Save as template
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Save as template">
        <p className="mb-3 text-sm text-muted">Saves the title, description, priority, estimate, goal, tags and checklist. Dates are not saved.</p>
        <ActionForm action={saveAsTemplateAction.bind(null, id)} className="space-y-3">
          <Field label="Template name" htmlFor="tpl-from-task">
            <Input id="tpl-from-task" name="name" defaultValue={title.slice(0, 80)} required autoFocus maxLength={80} />
            <FieldError name="name" />
          </Field>
          <SubmitButton pendingText="Saving…">Save template</SubmitButton>
        </ActionForm>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- templates

export type TemplateItem = {
  id: string;
  name: string;
  title: string;
  description: string;
  priority: string;
  estimatedMinutes: number | null;
  goalId: string | null;
  goalTitle: string | null;
  tags: string[];
  checklist: string[];
};

function TemplateForm({ tpl, goals, onDone }: { tpl?: TemplateItem; goals: GoalOption[]; onDone: () => void }) {
  const p = tpl ? `tpl-${tpl.id}` : "tpl-new";
  return (
    <ActionForm action={tpl ? updateTemplateAction.bind(null, tpl.id) : createTemplateAction} className="space-y-3" onSuccess={onDone}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Template name" htmlFor={`${p}-name`}>
          <Input id={`${p}-name`} name="name" defaultValue={tpl?.name} required maxLength={80} autoFocus />
          <FieldError name="name" />
        </Field>
        <Field label="Task title" htmlFor={`${p}-title`}>
          <Input id={`${p}-title`} name="title" defaultValue={tpl?.title} required />
          <FieldError name="title" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Priority" htmlFor={`${p}-prio`}>
          <Select id={`${p}-prio`} name="priority" defaultValue={tpl?.priority ?? "medium"}>
            {PRIORITIES.map((x) => (
              <option key={x} value={x}>
                {titleCase(x)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Estimated minutes" htmlFor={`${p}-est`}>
          <Input id={`${p}-est`} name="estimatedMinutes" type="number" min="1" defaultValue={tpl?.estimatedMinutes ?? ""} />
          <FieldError name="estimatedMinutes" />
        </Field>
        <Field label="Goal" htmlFor={`${p}-goal`}>
          <Select id={`${p}-goal`} name="goalId" defaultValue={tpl?.goalId ?? ""}>
            <option value="">No goal</option>
            {goals.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </Select>
          <FieldError name="goalId" />
        </Field>
      </div>
      <Field label="Tags" htmlFor={`${p}-tags`} hint="Comma separated">
        <Input id={`${p}-tags`} name="tags" defaultValue={tpl?.tags.join(", ")} placeholder="work, errands" />
      </Field>
      <Field label="Checklist" htmlFor={`${p}-check`} hint="One item per line">
        <Textarea id={`${p}-check`} name="checklist" rows={4} defaultValue={tpl?.checklist.join("\n")} />
        <FieldError name="checklist" />
      </Field>
      <Field label="Description" htmlFor={`${p}-desc`}>
        <Textarea id={`${p}-desc`} name="description" rows={2} defaultValue={tpl?.description} />
      </Field>
      <div className="flex gap-2">
        <SubmitButton pendingText="Saving…">{tpl ? "Save changes" : "Create template"}</SubmitButton>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </ActionForm>
  );
}

function TemplateCard({ tpl, goals }: { tpl: TemplateItem; goals: GoalOption[] }) {
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  if (editing) {
    return (
      <li className="rounded-lg border border-border p-3">
        <TemplateForm
          tpl={tpl}
          goals={goals}
          onDone={() => {
            setEditing(false);
            router.refresh();
          }}
        />
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-start gap-3 rounded-lg border border-border p-3">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{tpl.name}</p>
        <p className="text-sm text-muted">
          {tpl.title}
          {tpl.estimatedMinutes ? ` · ${formatMinutes(tpl.estimatedMinutes)}` : ""}
          {tpl.goalTitle ? ` · ${tpl.goalTitle}` : ""}
          {tpl.checklist.length ? ` · ${tpl.checklist.length} checklist item${tpl.checklist.length === 1 ? "" : "s"}` : ""}
        </p>
        <div className="mt-1 flex flex-wrap gap-1">
          <Badge>{tpl.priority}</Badge>
          {tpl.tags.map((t) => (
            <span key={t} className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted">
              #{t}
            </span>
          ))}
        </div>
        {err ? <p className="text-xs text-danger">{err}</p> : null}
      </div>
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await createFromTemplateAction(tpl.id);
              if (r && !r.ok) setErr(r.error);
            })
          }
        >
          {pending ? "Creating…" : "Use"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setEditing(true)} aria-label={`Edit template ${tpl.name}`}>
          <Pencil size={14} />
        </Button>
        <ConfirmButton title={`Delete template “${tpl.name}”?`} description="Tasks already made from it are kept." onConfirm={async () => { await deleteTemplateAction(tpl.id); router.refresh(); }}>
          <Trash2 size={14} />
          <span className="sr-only">Delete template {tpl.name}</span>
        </ConfirmButton>
      </div>
    </li>
  );
}

export function TemplatesButton({ templates, goals }: { templates: TemplateItem[]; goals: GoalOption[] }) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const router = useRouter();
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <LayoutTemplate size={16} /> Templates
      </Button>
      <Dialog open={open} onClose={() => { setOpen(false); setAdding(false); }} title="Task templates" wide>
        <p className="mb-3 text-sm text-muted">
          Pick a template to add a new task with its details, tags and checklist, then set a date. Save any task as a template from its page.
        </p>
        {adding ? (
          <div className="mb-3 rounded-lg border border-border p-3">
            <TemplateForm
              goals={goals}
              onDone={() => {
                setAdding(false);
                router.refresh();
              }}
            />
          </div>
        ) : (
          <Button size="sm" className="mb-3" onClick={() => setAdding(true)}>
            <Plus size={14} /> New template
          </Button>
        )}
        {templates.length ? (
          <ul className="space-y-2">
            {templates.map((t) => (
              <TemplateCard key={t.id} tpl={t} goals={goals} />
            ))}
          </ul>
        ) : !adding ? (
          <p className="py-4 text-center text-sm text-muted">No templates yet.</p>
        ) : null}
      </Dialog>
    </>
  );
}
