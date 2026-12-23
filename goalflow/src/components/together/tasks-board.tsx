"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useOptimistic, useState, useTransition } from "react";
import { AlertTriangle, Check, Clock, Flag, MoreHorizontal, Plus, Repeat, UserRound } from "lucide-react";
import { ActionForm, FieldError, SubmitButton } from "@/components/ui/action-form";
import { ConfirmButton, Dialog } from "@/components/ui/dialog";
import { Badge, Button, cn, Field, Input, Select, Textarea } from "@/components/ui";
import { JOINT_MODE_LABEL, JOINT_MODES, PRIORITIES, type GoalKind } from "@/lib/constants";
import { formatDate } from "@/lib/domain/periods";
import { REPEAT_LABEL, REPEAT_OPTIONS, type RepeatOption } from "@/lib/domain/shared-goals";
import { titleCase } from "@/lib/format";
import type { ActionResult } from "@/lib/validation/common";
import {
  createSharedTaskAction,
  deleteSharedTaskAction,
  reassignSharedTaskAction,
  setSharedTaskDoneAction,
  updateSharedTaskAction,
} from "@/server/actions/together";
import type { BoardItem } from "@/server/services/shared-tasks";
import { Avatar } from "./visuals";

type Person = { userId: string; name: string; email: string };
type Milestone = { id: string; title: string };

const WEEKDAYS: [number, string][] = [
  [1, "Mon"],
  [2, "Tue"],
  [3, "Wed"],
  [4, "Thu"],
  [5, "Fri"],
  [6, "Sat"],
  [7, "Sun"],
];

function useAction() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const run = (fn: () => Promise<ActionResult>) =>
    new Promise<ActionResult>((resolve) =>
      start(async () => {
        const r = await fn();
        setResult(r);
        resolve(r);
      }),
    );
  const message =
    result && !result.ok ? (
      <p role="alert" className="mt-2 rounded-lg bg-danger-soft p-2 text-sm text-danger">
        {result.error}
      </p>
    ) : result?.ok && result.message ? (
      <p role="status" className="mt-2 text-sm text-ok">
        {result.message}
      </p>
    ) : null;
  return { pending, run, message, clear: () => setResult(null) };
}

const nameOf = (p: Person, me: string) => (p.userId === me ? "Me" : p.name || p.email);

// ---------------------------------------------------------------- add a task

export function AddSharedTaskButton({
  goalId,
  me,
  people,
  canAssign,
  kind,
  milestones,
  defaultDate,
  defaultOpen = false,
  label = "Add task",
}: {
  goalId: string;
  me: string;
  people: Person[];
  canAssign: boolean;
  kind: GoalKind;
  milestones: Milestone[];
  defaultDate: string;
  defaultOpen?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [assignees, setAssignees] = useState<string[]>([me]);
  const [repeat, setRepeat] = useState<RepeatOption>("none");
  const router = useRouter();
  const uid = useId();
  const close = () => {
    setOpen(false);
    setAssignees([me]);
    setRepeat("none");
  };
  const toggle = (userId: string, on: boolean) => setAssignees((cur) => (on ? [...new Set([...cur, userId])] : cur.filter((x) => x !== userId)));
  const everyone = people.map((p) => p.userId);
  return (
    <>
      <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
        <Plus size={14} /> {label}
      </Button>
      <Dialog open={open} onClose={close} title="Add a task">
        <ActionForm
          action={createSharedTaskAction.bind(null, goalId)}
          onSuccess={() => {
            close();
            router.refresh();
          }}
          className="space-y-3"
        >
          <Field label="What needs doing?" htmlFor={`${uid}-title`}>
            <Input id={`${uid}-title`} name="title" required maxLength={300} autoFocus placeholder={kind === "couple" ? "e.g. Plan Friday date night" : "e.g. Read chapter 3"} />
            <FieldError name="title" />
          </Field>

          <fieldset>
            <legend className="mb-1 text-sm font-medium">Who does it?</legend>
            {canAssign ? (
              <>
                <div className="flex flex-wrap gap-2">
                  {people.map((p) => {
                    const on = assignees.includes(p.userId);
                    return (
                      <label
                        key={p.userId}
                        className={cn("flex cursor-pointer items-center gap-2 rounded-full border px-2 py-1 text-sm", on ? "border-accent bg-accent-soft" : "border-border")}
                      >
                        <input type="checkbox" name="assignees[]" value={p.userId} checked={on} onChange={(e) => toggle(p.userId, e.target.checked)} className="sr-only" />
                        <Avatar id={p.userId} name={p.name} email={p.email} size={22} />
                        {nameOf(p, me)}
                        {on ? <Check size={14} aria-hidden /> : null}
                      </label>
                    );
                  })}
                  {people.length > 1 ? (
                    <button type="button" className="text-sm text-accent underline-offset-2 hover:underline" onClick={() => setAssignees(assignees.length === everyone.length ? [me] : everyone)}>
                      {assignees.length === everyone.length ? "Just me" : kind === "couple" ? "Both of us" : "Everyone"}
                    </button>
                  ) : null}
                </div>
                <FieldError name="assignees" />
              </>
            ) : (
              <>
                <input type="hidden" name="assignees[]" value={me} />
                <p className="text-sm text-muted">You. Owners and admins can give tasks to other people.</p>
              </>
            )}
          </fieldset>

          {assignees.length > 1 ? (
            <fieldset>
              <legend className="mb-1 text-sm font-medium">How does it count as done?</legend>
              <div className="space-y-1 text-sm">
                {JOINT_MODES.map((m) => (
                  <label key={m} className="flex items-start gap-2">
                    <input type="radio" name="jointMode" value={m} defaultChecked={m === "all"} className="mt-1" />
                    <span>
                      {JOINT_MODE_LABEL[m]}
                      <span className="block text-xs text-muted">{m === "all" ? "Everyone ticks off their own part, like a daily workout." : "Done as soon as one of you does it, like booking a table."}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Field label="Day" htmlFor={`${uid}-date`} hint="Leave empty for any time.">
              <Input id={`${uid}-date`} name="date" type="date" defaultValue={defaultDate} />
              <FieldError name="date" />
            </Field>
            <Field label="Time (optional)" htmlFor={`${uid}-time`}>
              <Input id={`${uid}-time`} name="time" type="time" />
              <FieldError name="time" />
            </Field>
            <Field label="Minutes" htmlFor={`${uid}-dur`} className="col-span-2 sm:col-span-1">
              <Input id={`${uid}-dur`} name="durationMinutes" type="number" min={5} max={1440} step={5} placeholder="30" />
              <FieldError name="durationMinutes" />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Repeats" htmlFor={`${uid}-repeat`}>
              <Select id={`${uid}-repeat`} name="repeat" value={repeat} onChange={(e) => setRepeat(e.target.value as RepeatOption)}>
                {REPEAT_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {REPEAT_LABEL[r]}
                  </option>
                ))}
              </Select>
            </Field>
            {repeat !== "none" ? (
              <Field label="Until (optional)" htmlFor={`${uid}-until`}>
                <Input id={`${uid}-until`} name="repeatUntil" type="date" />
                <FieldError name="repeatUntil" />
              </Field>
            ) : null}
          </div>
          {repeat === "weekly" ? (
            <fieldset>
              <legend className="mb-1 text-sm font-medium">On these days</legend>
              <div className="flex flex-wrap gap-1.5">
                {WEEKDAYS.map(([n, label]) => (
                  <label key={n} className="flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                    <input type="checkbox" name="repeatDays[]" value={n} /> {label}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {repeat !== "none" ? <p className="text-xs text-muted">Repeating tasks need a day and a time. Times are in your time zone.</p> : null}

          <details className="rounded-lg border border-border p-3 text-sm">
            <summary className="cursor-pointer font-medium">More details</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Priority" htmlFor={`${uid}-priority`}>
                <Select id={`${uid}-priority`} name="priority" defaultValue="medium">
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {titleCase(p)}
                    </option>
                  ))}
                </Select>
              </Field>
              {milestones.length ? (
                <Field label="Milestone" htmlFor={`${uid}-milestone`}>
                  <Select id={`${uid}-milestone`} name="milestoneId" defaultValue="">
                    <option value="">None</option>
                    {milestones.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              <Field label="Notes" htmlFor={`${uid}-desc`} className="sm:col-span-2">
                <Textarea id={`${uid}-desc`} name="description" rows={2} maxLength={5000} />
              </Field>
            </div>
          </details>

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" onClick={close}>
              Cancel
            </Button>
            <SubmitButton>Add task</SubmitButton>
          </div>
        </ActionForm>
      </Dialog>
    </>
  );
}

// ---------------------------------------------------------------- one task

/** Tick box for the viewer's own copy. */
function DoneBox({ item, goalId }: { item: BoardItem; goalId: string }) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  // Show the tick straight away; the server's answer replaces it when the page refreshes.
  const [checked, setChecked] = useOptimistic(item.myDone);
  const router = useRouter();
  if (!item.myTaskId) return null;
  return (
    <span className="relative flex">
      <input
        type="checkbox"
        className="h-5 w-5 shrink-0 accent-accent"
        checked={checked}
        disabled={pending}
        aria-label={checked ? `Mark ${item.title} not done` : `Mark ${item.title} done`}
        onChange={(e) =>
          start(async () => {
            const next = e.target.checked;
            setChecked(next);
            const r = await setSharedTaskDoneAction(item.myTaskId!, goalId, next);
            setErr(r.ok ? null : r.error);
            router.refresh();
          })
        }
      />
      {err ? (
        <span role="alert" className="absolute top-6 left-0 z-10 w-56 rounded-lg bg-danger-soft p-2 text-xs text-danger shadow">
          {err}
        </span>
      ) : null}
    </span>
  );
}

function StatusDot({ item }: { item: BoardItem }) {
  if (item.myTaskId) return null;
  return item.complete ? (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ok text-surface" role="img" aria-label="Done">
      <Check size={13} />
    </span>
  ) : (
    <span className="inline-block h-5 w-5 shrink-0 rounded-full border-2 border-border" role="img" aria-label="Not done yet" />
  );
}

function JointParts({ item, me }: { item: BoardItem; me: string }) {
  if (!item.joint) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="sr-only">{`${item.joint.done} of ${item.joint.total} done:`}</span>
      {item.joint.parts.map((p) => (
        <span key={p.taskId} className={cn("flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs", p.done ? "bg-ok-soft" : "bg-surface-2 text-muted")}>
          <Avatar id={p.userId} name={p.name} size={18} />
          {p.userId === me ? "You" : p.name.split(" ")[0]}
          {p.done ? (
            <>
              <Check size={12} aria-hidden />
              <span className="sr-only">{p.doneByOther ? "(done by someone else)" : "(done)"}</span>
            </>
          ) : null}
        </span>
      ))}
    </span>
  );
}

export function BoardTaskRow({
  item,
  me,
  goalId,
  people,
  milestones,
  canAssign,
  compact = false,
  showDay = false,
}: {
  item: BoardItem;
  me: string;
  goalId: string;
  people: Person[];
  milestones: Milestone[];
  canAssign: boolean;
  compact?: boolean;
  showDay?: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const who = item.joint ? null : item.owner.id === me ? "You" : item.owner.name;
  const options = item.canManage ? (
    <TaskOptions open={menu} onClose={() => setMenu(false)} item={item} me={me} goalId={goalId} people={people} milestones={milestones} canAssign={canAssign} />
  ) : null;
  if (compact) {
    // Week columns are narrow: title, time and tiny avatars; the title opens the options.
    const avatars = item.joint ? item.joint.parts : [{ taskId: item.taskId, userId: item.owner.id, name: item.owner.name, done: item.complete, doneByOther: false }];
    const titleCls = cn("line-clamp-2 text-left text-[13px] leading-snug", item.complete && "text-muted line-through");
    return (
      <li className="flex items-start gap-2 py-1.5">
        <span className="mt-px">
          <DoneBox item={item} goalId={goalId} />
          <StatusDot item={item} />
        </span>
        <div className="min-w-0 flex-1">
          {item.canManage ? (
            <button type="button" onClick={() => setMenu(true)} className={cn(titleCls, "hover:underline")} aria-label={`${item.title}: options`}>
              {item.title}
            </button>
          ) : (
            <span className={titleCls}>{item.title}</span>
          )}
          <span className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted">
            {item.overdue ? (
              <>
                <AlertTriangle size={11} className="text-danger" aria-hidden />
                <span className="sr-only">overdue</span>
              </>
            ) : null}
            {item.recurring ? (
              <>
                <Repeat size={10} aria-hidden />
                <span className="sr-only">repeats</span>
              </>
            ) : null}
            {item.time ? <span className="tabular-nums">{item.time}</span> : null}
            <span className="flex items-center" role="img" aria-label={avatars.map((a) => `${a.userId === me ? "You" : a.name}${a.done ? " (done)" : ""}`).join(", ")}>
              {avatars.map((a, i) => (
                <span key={a.taskId} className={cn("rounded-full", i && "-ml-1", a.done && "ring-2 ring-ok")}>
                  <Avatar id={a.userId} name={a.name} size={16} />
                </span>
              ))}
            </span>
          </span>
        </div>
        {options}
      </li>
    );
  }
  const meta = [
    showDay && item.day ? formatDate(item.day, "EEE d LLL") : null,
    item.time,
    item.durationMinutes ? `${item.durationMinutes} min` : null,
    item.milestoneTitle,
  ].filter(Boolean);
  return (
    <li className={cn("flex items-start gap-2.5", compact ? "py-1.5" : "py-2.5")}>
      <span className="mt-0.5">
        <DoneBox item={item} goalId={goalId} />
        <StatusDot item={item} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn("text-sm", !compact && "font-medium", item.complete && "text-muted line-through")}>{item.title}</span>
          {item.recurring ? (
            <>
              <Repeat size={12} className="text-muted" aria-hidden />
              <span className="sr-only">repeats</span>
            </>
          ) : null}
          {item.priority === "critical" || item.priority === "high" ? (
            <Badge tone={item.priority === "critical" ? "danger" : "warn"}>
              <Flag size={10} aria-hidden /> {item.priority}
            </Badge>
          ) : null}
          {item.overdue ? (
            <Badge tone="danger">
              <AlertTriangle size={10} aria-hidden /> overdue
            </Badge>
          ) : null}
          {item.joint && item.joint.mode === "any" ? <Badge>one of you</Badge> : null}
        </div>
        {!compact || item.joint ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            {item.joint ? <JointParts item={item} me={me} /> : null}
            {meta.length ? (
              <span className="flex items-center gap-1">
                <Clock size={11} aria-hidden />
                {meta.join(" · ")}
              </span>
            ) : null}
            {item.assignedBy && !compact ? <span>from {item.assignedBy.id === me ? "you" : item.assignedBy.name}</span> : null}
          </div>
        ) : null}
      </div>
      {who && !compact ? (
        <span className="flex items-center gap-1.5 text-xs text-muted">
          <Avatar id={item.owner.id} name={item.owner.name} size={22} />
          <span className="hidden sm:inline">{who}</span>
        </span>
      ) : null}
      {item.canManage ? (
        <>
          <button type="button" onClick={() => setMenu(true)} className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-fg" aria-label={`Options for ${item.title}`}>
            <MoreHorizontal size={16} />
          </button>
          {options}
        </>
      ) : null}
    </li>
  );
}

function TaskOptions({
  open,
  onClose,
  item,
  me,
  goalId,
  people,
  milestones,
  canAssign,
}: {
  open: boolean;
  onClose: () => void;
  item: BoardItem;
  me: string;
  goalId: string;
  people: Person[];
  milestones: Milestone[];
  canAssign: boolean;
}) {
  const router = useRouter();
  const uid = useId();
  const move = useAction();
  const del = useAction();
  const [to, setTo] = useState("");
  const targets = people.filter((p) => p.userId !== item.owner.id && (canAssign || p.userId === me));
  const done = () => {
    onClose();
    router.refresh();
  };
  return (
    <Dialog open={open} onClose={onClose} title="Task options">
      <ActionForm action={updateSharedTaskAction.bind(null, item.taskId, goalId)} onSuccess={done} className="space-y-3">
        <Field label="Title" htmlFor={`${uid}-title`}>
          <Input id={`${uid}-title`} name="title" defaultValue={item.title} required maxLength={300} />
          <FieldError name="title" />
        </Field>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Day" htmlFor={`${uid}-date`}>
            <Input id={`${uid}-date`} name="date" type="date" defaultValue={item.day ?? ""} />
            <FieldError name="date" />
          </Field>
          <Field label="Time" htmlFor={`${uid}-time`}>
            <Input id={`${uid}-time`} name="time" type="time" defaultValue={item.time ?? ""} />
          </Field>
          <Field label="Minutes" htmlFor={`${uid}-dur`} className="col-span-2 sm:col-span-1">
            <Input id={`${uid}-dur`} name="durationMinutes" type="number" min={5} max={1440} step={5} defaultValue={item.durationMinutes ?? ""} />
            <FieldError name="durationMinutes" />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Priority" htmlFor={`${uid}-priority`}>
            <Select id={`${uid}-priority`} name="priority" defaultValue={item.priority}>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {titleCase(p)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Milestone" htmlFor={`${uid}-milestone`}>
            <Select id={`${uid}-milestone`} name="milestoneId" defaultValue={item.milestoneId ?? ""}>
              <option value="">None</option>
              {milestones.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title}
                </option>
              ))}
              {item.milestoneId && !milestones.some((m) => m.id === item.milestoneId) ? <option value={item.milestoneId}>{item.milestoneTitle ?? "Finished milestone"}</option> : null}
            </Select>
          </Field>
        </div>
        <Field label="Notes" htmlFor={`${uid}-desc`}>
          <Textarea id={`${uid}-desc`} name="description" rows={2} defaultValue={item.description} maxLength={5000} />
        </Field>
        {item.joint ? <p className="text-xs text-muted">Changes apply to everyone's copy of this task.</p> : null}
        <div className="flex justify-end">
          <SubmitButton>Save changes</SubmitButton>
        </div>
      </ActionForm>

      {!item.joint && !item.complete && targets.length ? (
        <div className="mt-4 border-t border-border pt-4">
          <h3 className="mb-2 flex items-center gap-1.5 text-sm font-medium">
            <UserRound size={14} aria-hidden /> Give it to someone else
          </h3>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Person" htmlFor={`${uid}-to`} className="min-w-40 flex-1">
              <Select id={`${uid}-to`} value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">Choose…</option>
                {targets.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.userId === me ? "Me" : p.name || p.email}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              disabled={!to || move.pending}
              onClick={async () => {
                const r = await move.run(() => reassignSharedTaskAction(item.taskId, goalId, to));
                if (r.ok) done();
              }}
            >
              {move.pending ? "Moving…" : "Move"}
            </Button>
          </div>
          {item.recurring ? <p className="mt-1 text-xs text-muted">Upcoming repeats move too.</p> : null}
          {move.message}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-border pt-4">
        {item.recurring ? (
          <ConfirmButton
            title="Stop this task repeating?"
            description="Copies from this day on are removed. Earlier and finished ones stay."
            confirmLabel="Stop repeating"
            onConfirm={async () => {
              const r = await del.run(() => deleteSharedTaskAction(item.taskId, goalId, "series"));
              if (r.ok) done();
            }}
          >
            Stop repeating
          </ConfirmButton>
        ) : null}
        <ConfirmButton
          title="Delete this task?"
          description={item.joint ? "It's removed for everyone it was shared with." : item.recurring ? "Only this day's copy is removed." : undefined}
          onConfirm={async () => {
            const r = await del.run(() => deleteSharedTaskAction(item.taskId, goalId, "one"));
            if (r.ok) done();
          }}
        >
          Delete
        </ConfirmButton>
      </div>
      {del.message}
      {item.myTaskId ? (
        <p className="mt-3 text-xs text-muted">
          Need reminders, a checklist or a timer?{" "}
          <Link href={`/tasks/${item.myTaskId}`} className="text-accent hover:underline">
            Open it in your tasks
          </Link>
          .
        </p>
      ) : null}
    </Dialog>
  );
}
