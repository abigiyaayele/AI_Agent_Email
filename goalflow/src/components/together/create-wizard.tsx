"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Heart, Plus, Trash2, User, Users } from "lucide-react";
import { Badge, Button, cn, Field, Input, LinkButton, Select, Textarea } from "@/components/ui";
import { GOAL_COLORS, GOAL_ICONS, GOAL_KIND_LABEL, GOAL_VISIBILITY_LABEL, type GoalColor, type GoalIcon as GoalIconKey, type GoalKind, type GoalVisibility } from "@/lib/constants";
import { titleCase } from "@/lib/format";
import { createTogetherGoalAction, searchConnectionsAction, type CreateTogetherResult } from "@/server/actions/together";
import { GOAL_ICON_COMPONENT, GOAL_ICON_LABEL } from "./visuals";
import { ShareLinks } from "./share-links";
import { applyTemplate, findTemplate, GOAL_TEMPLATES } from "@/lib/domain/goal-templates";

type Metric = "numeric" | "milestones" | "tasks";
type Draft = {
  kind: GoalKind;
  title: string;
  purpose: string;
  description: string;
  category: string;
  icon: GoalIconKey;
  color: GoalColor;
  metricType: Metric;
  unit: string;
  startValue: string;
  targetValue: string;
  lessIsBetter: boolean;
  successCriteria: string;
  startDate: string;
  targetDate: string;
  milestones: { title: string; dueDate: string }[];
  visibility: GoalVisibility;
  invites: string[];
};

const STEPS = ["The goal", "Measuring it", "Dates & milestones", "Who joins"] as const;
const FIELD_STEP: Record<string, number> = {
  kind: 0,
  title: 0,
  purpose: 0,
  category: 0,
  metricType: 1,
  unit: 1,
  startValue: 1,
  targetValue: 1,
  direction: 1,
  successCriteria: 1,
  startDate: 2,
  targetDate: 2,
  milestones: 2,
  invites: 3,
};

const KIND_ICON = { personal: User, couple: Heart, shared: Users } as const;
const KIND_HINT: Record<GoalKind, string> = {
  personal: "A goal for yourself. You can invite people later.",
  couple: "You and your partner, side by side: save, plan, grow together.",
  shared: "Friends or family working toward the same thing.",
};

function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function CreateWizard({
  today,
  categories,
  initial,
}: {
  today: string;
  categories: readonly string[];
  initial: { kind?: GoalKind; title?: string; template?: string };
}) {
  const [step, setStep] = useState(0);
  const startTemplate = findTemplate(initial.template);
  const [templateId, setTemplateId] = useState<string | null>(startTemplate?.id ?? null);
  const [d, setD] = useState<Draft>(() => ({
    kind: initial.kind ?? "shared",
    title: initial.title ?? "",
    purpose: "",
    description: "",
    category: initial.kind === "couple" ? "relationships" : "personal",
    icon: initial.kind === "couple" ? "heart" : "target",
    color: initial.kind === "couple" ? "rose" : "teal",
    metricType: "numeric",
    unit: "",
    startValue: "0",
    targetValue: "",
    lessIsBetter: false,
    successCriteria: "",
    startDate: today,
    targetDate: addDays(today, 90),
    milestones: [],
    visibility: "everyone",
    invites: [],
    ...(startTemplate ? applyTemplate(startTemplate, today) : {}),
  }));

  function pickTemplate(id: string) {
    const t = findTemplate(id);
    if (!t) return;
    setTemplateId(id);
    setErrors({});
    // Keep the people already added; everything else comes from the template and stays editable.
    setD((x) => ({ ...x, ...applyTemplate(t, x.startDate || today) }));
  }
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState("");
  const [pending, start] = useTransition();
  const [done, setDone] = useState<Extract<CreateTogetherResult, { ok: true }>["data"] | null>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const steps = d.kind === "personal" ? STEPS.slice(0, 3) : STEPS;
  const last = step === steps.length - 1;

  function check(s: number): Record<string, string> {
    const e: Record<string, string> = {};
    if (s === 0 && !d.title.trim()) e.title = "Give the goal a name";
    if (s === 1 && d.metricType === "numeric") {
      if (d.targetValue.trim() === "" || !Number.isFinite(Number(d.targetValue))) e.targetValue = "What number are you aiming for?";
      else if (d.lessIsBetter ? Number(d.targetValue) >= Number(d.startValue || 0) : Number(d.targetValue) <= Number(d.startValue || 0))
        e.targetValue = d.lessIsBetter ? "For a goal where less is better, the target should be below where you start" : "The target should be above where you start";
    }
    if (s === 2) {
      if (!d.startDate) e.startDate = "Pick a start date";
      if (!d.targetDate) e.targetDate = "Pick a target date";
      else if (d.targetDate < d.startDate) e.targetDate = "The target date must be after the start date";
      d.milestones.forEach((m, i) => {
        if (!m.title.trim()) e[`milestones.${i}.title`] = "Name this milestone or remove it";
      });
    }
    if (s === 3 && d.kind === "couple" && d.invites.length > 1) e.invites = "A couples goal is for two people: invite your partner only";
    return e;
  }

  function next() {
    const e = check(step);
    setErrors(e);
    if (Object.keys(e).length) return;
    setStep((x) => Math.min(x + 1, steps.length - 1));
  }

  function addEmails(raw: string) {
    const list = raw
      .split(/[\s,;]+/)
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    const bad = list.filter((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
    if (bad.length) {
      setErrors({ invites: `“${bad[0]}” doesn't look like an email address` });
      return;
    }
    setErrors({});
    setD((x) => ({ ...x, invites: [...new Set([...x.invites, ...list])] }));
    setEmailDraft("");
  }

  function submit() {
    for (let s = 0; s < steps.length; s++) {
      const e = check(s);
      if (Object.keys(e).length) {
        setErrors(e);
        setStep(s);
        return;
      }
    }
    if (emailDraft.trim()) {
      setErrors({ invites: "Press Add to include the email you typed, or clear it" });
      return;
    }
    setServerError(null);
    start(async () => {
      const res = await createTogetherGoalAction({
        kind: d.kind,
        title: d.title,
        purpose: d.purpose,
        description: d.description,
        successCriteria: d.successCriteria,
        category: d.category,
        icon: d.icon,
        color: d.color,
        visibility: d.visibility,
        startDate: d.startDate,
        targetDate: d.targetDate,
        metricType: d.metricType,
        unit: d.unit,
        direction: d.lessIsBetter ? "decrease" : "increase",
        startValue: d.metricType === "numeric" ? d.startValue : "",
        targetValue: d.metricType === "numeric" ? d.targetValue : "",
        milestones: d.milestones.map((m) => ({ title: m.title, dueDate: m.dueDate })),
        invites: d.kind === "personal" ? [] : d.invites,
      });
      if (res.ok) {
        setDone(res.data!);
        return;
      }
      setServerError(res.error);
      if (res.fieldErrors) {
        setErrors(res.fieldErrors);
        const first = Object.keys(res.fieldErrors)[0]?.split(".")[0];
        if (first && first in FIELD_STEP) setStep(Math.min(FIELD_STEP[first]!, steps.length - 1));
      }
    });
  }

  if (done) return <Created data={done} title={d.title} />;

  return (
    <div className="mx-auto max-w-2xl">
      <ol className="mb-5 flex items-center gap-2" aria-label="Steps">
        {steps.map((label, i) => (
          <li key={label} className="flex flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => i < step && setStep(i)}
              disabled={i > step}
              aria-current={i === step ? "step" : undefined}
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
                i < step ? "bg-accent text-accent-fg" : i === step ? "border-2 border-accent text-accent" : "border border-border text-muted",
              )}
            >
              {i < step ? <Check size={14} aria-hidden /> : i + 1}
              <span className="sr-only">{label}</span>
            </button>
            <span className={cn("hidden text-sm sm:inline", i === step ? "font-medium" : "text-muted")}>{label}</span>
            {i < steps.length - 1 ? <span className="h-px flex-1 bg-border" aria-hidden /> : null}
          </li>
        ))}
      </ol>

      <div className="rounded-2xl border border-border bg-surface p-4 sm:p-6">
        {step === 0 ? (
          <div className="space-y-5">
            <details className="group rounded-xl border border-border p-3" open={!templateId && !d.title}>
              <summary className="cursor-pointer text-sm font-medium">
                {templateId ? `Started from “${findTemplate(templateId)?.name}”. Pick another template` : "Start from a template (optional)"}
              </summary>
              <ul className="mt-3 grid gap-2 sm:grid-cols-3" aria-label="Goal templates">
                {GOAL_TEMPLATES.map((t) => {
                  const Icon = GOAL_ICON_COMPONENT[t.icon];
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => pickTemplate(t.id)}
                        aria-pressed={templateId === t.id}
                        className={cn(
                          `goal-${t.color} flex h-full w-full items-start gap-2 rounded-lg border p-2.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-accent`,
                          templateId === t.id ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-2",
                        )}
                      >
                        <span className="goal-tint goal-ink flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" aria-hidden>
                          <Icon size={15} />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-medium">{t.name}</span>
                          <span className="block text-xs text-muted">{t.blurb}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </details>
            {templateId ? (
              <p role="status" className="text-sm text-muted">
                We filled in the goal, how to measure it, the dates and {d.milestones.length} milestones. Change anything you like.
              </p>
            ) : null}
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Who is this goal for?</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {(["personal", "couple", "shared"] as const).map((k) => {
                  const Icon = KIND_ICON[k];
                  return (
                    <label
                      key={k}
                      className={cn(
                        "flex cursor-pointer flex-col gap-1 rounded-xl border p-3 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
                        d.kind === k ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-2",
                      )}
                    >
                      <input
                        type="radio"
                        name="kind"
                        value={k}
                        checked={d.kind === k}
                        onChange={() => setD((x) => ({ ...x, kind: k, ...(k === "couple" && x.color === "teal" ? { color: "rose", icon: "heart" } : {}) }))}
                        className="sr-only"
                      />
                      <span className="flex items-center gap-2 font-medium">
                        <Icon size={16} aria-hidden /> {GOAL_KIND_LABEL[k]}
                      </span>
                      <span className="text-xs text-muted">{KIND_HINT[k]}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <Field label="Goal" htmlFor="title" hint="Say it the way you'd tell a friend. “Save $10,000 for our wedding” beats “Money”.">
              <Input id="title" value={d.title} maxLength={200} onChange={(e) => set("title", e.target.value)} aria-invalid={Boolean(errors.title)} />
              {errors.title ? <p className="mt-1 text-xs text-danger">{errors.title}</p> : null}
            </Field>
            <Field label="Why it matters" htmlFor="purpose" hint="Optional. You'll see this when motivation dips.">
              <Textarea id="purpose" rows={2} maxLength={2000} value={d.purpose} onChange={(e) => set("purpose", e.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Category" htmlFor="category">
                <Select id="category" value={d.category} onChange={(e) => set("category", e.target.value)}>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {titleCase(c)}
                    </option>
                  ))}
                </Select>
              </Field>
              <fieldset>
                <legend className="mb-1 text-sm font-medium">Colour</legend>
                <div className="flex flex-wrap gap-2">
                  {GOAL_COLORS.map((c) => (
                    <label key={c} className="cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent rounded-full">
                      <input type="radio" name="color" value={c} checked={d.color === c} onChange={() => set("color", c)} className="sr-only" />
                      <span className="sr-only">{titleCase(c)}</span>
                      <span aria-hidden className={cn(`goal-${c} goal-fill block h-8 w-8 rounded-full ring-offset-2 ring-offset-surface`, d.color === c && "ring-2 ring-fg")} />
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
            <fieldset>
              <legend className="mb-1 text-sm font-medium">Icon</legend>
              <div className="flex flex-wrap gap-2">
                {GOAL_ICONS.map((ic) => {
                  const Icon = GOAL_ICON_COMPONENT[ic];
                  return (
                    <label
                      key={ic}
                      className={cn(
                        `goal-${d.color} flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent`,
                        d.icon === ic ? "goal-tint goal-ink border-transparent" : "border-border text-muted hover:bg-surface-2",
                      )}
                      title={GOAL_ICON_LABEL[ic]}
                    >
                      <input type="radio" name="icon" value={ic} checked={d.icon === ic} onChange={() => set("icon", ic)} className="sr-only" />
                      <span className="sr-only">{GOAL_ICON_LABEL[ic]}</span>
                      <Icon size={18} aria-hidden />
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="space-y-5">
            <fieldset>
              <legend className="mb-2 text-sm font-medium">How will you track progress?</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {(
                  [
                    ["numeric", "A number", "Money saved, books read, km run, hours studied."],
                    ["milestones", "Milestones", "Big steps you tick off, like “Book the venue”."],
                    ["tasks", "Tasks done", "Progress follows the tasks everyone finishes."],
                  ] as const
                ).map(([value, label, hint]) => (
                  <label
                    key={value}
                    className={cn(
                      "flex cursor-pointer flex-col gap-1 rounded-xl border p-3 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
                      d.metricType === value ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-2",
                    )}
                  >
                    <input type="radio" name="metricType" value={value} checked={d.metricType === value} onChange={() => set("metricType", value)} className="sr-only" />
                    <span className="font-medium">{label}</span>
                    <span className="text-xs text-muted">{hint}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            {d.metricType === "numeric" ? (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Unit" htmlFor="unit" hint="e.g. $, books, km">
                    <Input id="unit" value={d.unit} maxLength={40} onChange={(e) => set("unit", e.target.value)} />
                  </Field>
                  <Field label="Starting from" htmlFor="startValue">
                    <Input id="startValue" type="number" step="any" value={d.startValue} onChange={(e) => set("startValue", e.target.value)} />
                  </Field>
                  <Field label="Target" htmlFor="targetValue">
                    <Input
                      id="targetValue"
                      type="number"
                      step="any"
                      value={d.targetValue}
                      onChange={(e) => set("targetValue", e.target.value)}
                      aria-invalid={Boolean(errors.targetValue)}
                    />
                  </Field>
                </div>
                {errors.targetValue ? <p className="text-xs text-danger">{errors.targetValue}</p> : null}
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={d.lessIsBetter} onChange={(e) => set("lessIsBetter", e.target.checked)} />
                  Less is better (for example, losing weight or paying off debt)
                </label>
              </div>
            ) : (
              <p className="rounded-lg bg-surface-2 p-3 text-sm text-muted">
                {d.metricType === "milestones"
                  ? "You'll add milestones in the next step. Progress grows as each one is reached."
                  : "Progress is based on the tasks linked to this goal, weighted by their size. Everyone's tasks count."}
              </p>
            )}
            <Field label="How will you know it's done?" htmlFor="successCriteria" hint="Make it something you can check. “$10,000 in the joint account by 31 Dec” is clear; “save more” isn't.">
              <Textarea id="successCriteria" rows={2} maxLength={2000} value={d.successCriteria} onChange={(e) => set("successCriteria", e.target.value)} />
            </Field>
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Start" htmlFor="startDate">
                <Input id="startDate" type="date" value={d.startDate} onChange={(e) => set("startDate", e.target.value)} aria-invalid={Boolean(errors.startDate)} />
                {errors.startDate ? <p className="mt-1 text-xs text-danger">{errors.startDate}</p> : null}
              </Field>
              <Field label="Target date" htmlFor="targetDate">
                <Input id="targetDate" type="date" value={d.targetDate} onChange={(e) => set("targetDate", e.target.value)} aria-invalid={Boolean(errors.targetDate)} />
                {errors.targetDate ? <p className="mt-1 text-xs text-danger">{errors.targetDate}</p> : null}
              </Field>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Quick durations">
              {(
                [
                  ["30 days", 29],
                  ["90 days", 89],
                  ["6 months", 182],
                  ["1 year", 364],
                ] as const
              ).map(([label, days]) => (
                <Button key={label} size="sm" onClick={() => set("targetDate", addDays(d.startDate || today, days))}>
                  {label}
                </Button>
              ))}
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-medium">Milestones</h3>
                <Button size="sm" onClick={() => set("milestones", [...d.milestones, { title: "", dueDate: "" }])} disabled={d.milestones.length >= 20}>
                  <Plus size={14} /> Add milestone
                </Button>
              </div>
              {d.milestones.length === 0 ? (
                <p className="text-sm text-muted">Break a big goal into a few checkpoints, for example “First $2,500” or “Halfway there”.</p>
              ) : (
                <ul className="space-y-2">
                  {d.milestones.map((m, i) => (
                    <li key={i} className="flex flex-wrap items-start gap-2">
                      <div className="min-w-40 flex-1">
                        <Input
                          aria-label={`Milestone ${i + 1}`}
                          placeholder={`Milestone ${i + 1}`}
                          value={m.title}
                          maxLength={200}
                          onChange={(e) => set("milestones", d.milestones.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                        />
                        {errors[`milestones.${i}.title`] ? <p className="mt-1 text-xs text-danger">{errors[`milestones.${i}.title`]}</p> : null}
                      </div>
                      <Input
                        type="date"
                        aria-label={`Milestone ${i + 1} due date`}
                        className="w-40"
                        value={m.dueDate}
                        min={d.startDate}
                        max={d.targetDate}
                        onChange={(e) => set("milestones", d.milestones.map((x, j) => (j === i ? { ...x, dueDate: e.target.value } : x)))}
                      />
                      <Button size="sm" variant="ghost" aria-label={`Remove milestone ${i + 1}`} onClick={() => set("milestones", d.milestones.filter((_, j) => j !== i))}>
                        <Trash2 size={14} />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {d.kind !== "personal" ? (
              <fieldset>
                <legend className="mb-1 text-sm font-medium">What people see</legend>
                {(["everyone", "summary"] as const).map((v) => (
                  <label key={v} className="flex items-center gap-2 py-1 text-sm">
                    <input type="radio" name="visibility" value={v} checked={d.visibility === v} onChange={() => set("visibility", v)} />
                    {GOAL_VISIBILITY_LABEL[v]}
                  </label>
                ))}
                <p className="mt-1 text-xs text-muted">Only people in the goal can see it. Nobody else can find it.</p>
              </fieldset>
            ) : null}
          </div>
        ) : null}

        {step === 3 && d.kind !== "personal" ? (
          <InviteStep
            kind={d.kind}
            invites={d.invites}
            emailDraft={emailDraft}
            setEmailDraft={setEmailDraft}
            onAdd={addEmails}
            onRemove={(e) => set("invites", d.invites.filter((x) => x !== e))}
            error={errors.invites ?? Object.entries(errors).find(([k]) => k.startsWith("invites."))?.[1]}
          />
        ) : null}

        {serverError ? (
          <p role="alert" className="mt-4 rounded-lg bg-danger-soft p-3 text-sm text-danger">
            {serverError}
          </p>
        ) : null}

        <div className="mt-6 flex items-center justify-between gap-2 border-t border-border pt-4">
          {step > 0 ? (
            <Button onClick={() => setStep((x) => x - 1)}>
              <ArrowLeft size={14} /> Back
            </Button>
          ) : (
            <LinkButton href="/together" variant="ghost">
              Cancel
            </LinkButton>
          )}
          {last ? (
            <Button variant="primary" onClick={submit} disabled={pending} aria-busy={pending}>
              {pending ? "Creating…" : d.kind === "personal" ? "Create goal" : d.invites.length ? "Create and invite" : "Create goal"}
            </Button>
          ) : (
            <Button variant="primary" onClick={next}>
              Next <ArrowRight size={14} />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function InviteStep({
  kind,
  invites,
  emailDraft,
  setEmailDraft,
  onAdd,
  onRemove,
  error,
}: {
  kind: GoalKind;
  invites: string[];
  emailDraft: string;
  setEmailDraft: (v: string) => void;
  onAdd: (raw: string) => void;
  onRemove: (email: string) => void;
  error?: string;
}) {
  const [people, setPeople] = useState<{ id: string; name: string; email: string }[]>([]);
  useEffect(() => {
    let live = true;
    searchConnectionsAction("").then((r) => live && setPeople(r)).catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const suggestions = useMemo(() => people.filter((p) => !invites.includes(p.email.toLowerCase())), [people, invites]);
  const full = kind === "couple" && invites.length >= 1;
  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-medium">{kind === "couple" ? "Invite your partner" : "Invite people"}</h3>
        <p className="text-sm text-muted">
          They'll get an invitation in GoalFlow (and by email, when email is set up). You can also share a link once the goal is created, or skip this and invite later.
        </p>
      </div>
      <div className="flex gap-2">
        <div className="flex-1">
          <label htmlFor="invite-email" className="sr-only">
            Email address
          </label>
          <Input
            id="invite-email"
            type="email"
            placeholder={kind === "couple" ? "partner@example.com" : "friend@example.com, family@example.com"}
            value={emailDraft}
            disabled={full}
            onChange={(e) => setEmailDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onAdd(emailDraft);
              }
            }}
            aria-invalid={Boolean(error)}
          />
        </div>
        <Button onClick={() => onAdd(emailDraft)} disabled={!emailDraft.trim() || full}>
          Add
        </Button>
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
      {invites.length ? (
        <ul className="flex flex-wrap gap-2" aria-label="People to invite">
          {invites.map((e) => (
            <li key={e}>
              <Badge tone="accent" className="py-1 text-sm">
                {e}
                <button type="button" onClick={() => onRemove(e)} aria-label={`Remove ${e}`} className="ml-1 rounded hover:bg-accent/20">
                  ×
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {suggestions.length && !full ? (
        <div>
          <p className="mb-1 text-xs font-medium text-muted">People you already share goals with</p>
          <ul className="flex flex-wrap gap-2">
            {suggestions.map((p) => (
              <li key={p.id}>
                <Button size="sm" onClick={() => onAdd(p.email)}>
                  <Plus size={12} /> {p.name || p.email}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function Created({ data, title }: { data: NonNullable<Extract<CreateTogetherResult, { ok: true }>["data"]>; title: string }) {
  return (
    <div className="goal-pop mx-auto max-w-xl rounded-2xl border border-border bg-surface p-6 text-center">
      <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-ok-soft text-ok">
        <Check size={28} aria-hidden />
      </div>
      <h2 className="text-lg font-semibold" role="status">
        “{title}” is ready
      </h2>
      {data.kind === "personal" ? (
        <p className="mt-1 text-sm text-muted">Add the first task and make today count.</p>
      ) : data.invites.length ? (
        <p className="mt-1 text-sm text-muted">Invitations are waiting for the people you added. You can also send each link yourself.</p>
      ) : (
        <p className="mt-1 text-sm text-muted">Invite people from the goal's People tab whenever you're ready.</p>
      )}
      {data.invites.length ? (
        <div className="mt-4 text-left">
          <ShareLinks title={title} links={data.invites.map((i) => ({ label: i.email, url: i.url }))} />
        </div>
      ) : null}
      {data.skipped.length ? (
        <ul className="mt-3 text-left text-xs text-muted">
          {data.skipped.map((s) => (
            <li key={s.email}>
              {s.email}: {s.reason}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link href={data.kind === "personal" ? `/goals/${data.goalId}` : `/together/${data.goalId}`} className="inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg hover:opacity-90">
          Open the goal
        </Link>
        <LinkButton href="/together">Back to Together</LinkButton>
      </div>
    </div>
  );
}
