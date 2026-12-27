"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { Badge, Button, Card, Field, Input, Select, Textarea, cn } from "@/components/ui";
import { GOAL_CATEGORIES, GOAL_LEVEL_LABEL, PRIORITIES, type GoalCategory } from "@/lib/constants";
import type { DraftPlan, DraftTask } from "@/lib/domain/breakdown";
import { titleCase } from "@/lib/format";
import { applyPlanAction, draftPlanAction } from "@/server/actions/goals";
import type { ApplyPlan } from "@/lib/validation/goal";

const STEPS = ["Outcome", "Measure", "Details", "Schedule", "Review"] as const;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const LEVEL_WORD: Record<string, string> = { year: "Yearly", half: "Six months", quarter: "Quarterly", month: "Monthly", week: "Weekly", day: "Daily" };

type ItemForm = { title: string; creator: string; size: string; startDate: string; endDate: string; priority: DraftTask["priority"] };

type Form = {
  title: string;
  description: string;
  category: GoalCategory;
  outcome: string;
  unit: string;
  direction: "increase" | "decrease";
  startValue: string;
  targetValue: string;
  startDate: string;
  targetDate: string;
  estimatedHours: string;
  milestones: { title: string; weight: string }[];
  items: ItemForm[];
  sizeUnit: string;
  sessionMinutes: string;
  activeDays: number[];
  finishBy: string;
  sizePerDay: string;
  includeHalves: boolean;
  dailyAction: string;
  weeksForMonths: string;
  useAi: boolean;
};

/** A saved, still pending goal plan suggestion to continue reviewing. */
export type ResumePlan = {
  suggestionId: string;
  title: string;
  source: "rules" | "ai";
  plan: ApplyPlan;
  workload: DraftPlan["workload"] | null;
  notes: string[];
  summary: { level: string; text: string }[];
  warnings: string[];
};

type EditableGoal = ApplyPlan["goals"][number];
type EditableTask = ApplyPlan["tasks"][number];
type PlanState = {
  goals: EditableGoal[];
  tasks: EditableTask[];
  items: ApplyPlan["items"];
  milestones: DraftPlan["milestones"];
  workload: DraftPlan["workload"] | null;
  summary: { level: string; text: string }[];
  warnings: string[];
  source: string;
  notes: string[];
};

const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));

/** Reading goals get reading words; any other goal gets neutral ones. */
function wordsFor(form: Pick<Form, "unit" | "title" | "sizeUnit">) {
  const reading = /\b(books?|pages?|chapters?|novels?|read|reading)\b/i.test(`${form.unit} ${form.title}`);
  const one = form.unit.trim().replace(/s$/i, "") || "item";
  return {
    reading,
    items: reading ? "Books" : `${one.charAt(0).toUpperCase()}${one.slice(1)}s`,
    item: reading ? "book" : one,
    creator: reading ? "Author" : "By / with",
    size: form.sizeUnit.trim() || (reading ? "pages" : "units"),
    minutes: reading ? "Reading time per day" : "Time per day",
    days: reading ? "Preferred reading days" : "Preferred days",
  };
}

export function PlanWizard({
  today,
  yearEnd,
  aiEnabled,
  resume,
  workingDays,
}: {
  today: string;
  yearEnd: string;
  aiEnabled: boolean;
  resume?: ResumePlan;
  workingDays: number[];
}) {
  const router = useRouter();
  const [step, setStep] = useState(resume ? 4 : 0);
  const [suggestionId, setSuggestionId] = useState<string | null>(resume?.suggestionId ?? null);
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [showAllTasks, setShowAllTasks] = useState(false);
  const root = resume?.plan.goals.find((g) => g.parentKey === null);
  const saved = resume?.plan.settings ?? null;
  const [form, setForm] = useState<Form>({
    title: resume?.title ?? "",
    description: "",
    category: resume?.plan.category ?? "personal",
    outcome: resume?.plan.description ?? "",
    unit: root?.unit ?? "",
    direction: root?.direction ?? "increase",
    startValue: root ? String(root.startValue) : "0",
    targetValue: root ? String(root.targetValue) : "",
    startDate: root?.startDate ?? today,
    targetDate: root?.targetDate ?? yearEnd,
    estimatedHours: str(saved?.estimatedHours),
    milestones: resume?.plan.milestones.map((m) => ({ title: m.title, weight: String(m.weight) })) ?? [],
    items:
      resume?.plan.items.map((i) => ({
        title: i.title,
        creator: i.creator,
        size: str(i.size),
        startDate: i.fixedDates ? (i.startDate ?? "") : "",
        endDate: i.fixedDates ? (i.dueDate ?? "") : "",
        priority: i.priority,
      })) ?? [],
    sizeUnit: saved?.sizeUnit ?? "",
    sessionMinutes: str(saved?.sessionMinutes),
    activeDays: saved?.activeDays?.length ? saved.activeDays : workingDays,
    finishBy: saved?.finishBy ?? "",
    sizePerDay: str(saved?.sizePerDay),
    includeHalves: saved?.includeHalves ?? false,
    dailyAction: saved?.dailyAction ?? "",
    weeksForMonths: String(saved?.weeksForMonths ?? 1),
    useAi: aiEnabled,
  });
  const [plan, setPlan] = useState<PlanState | null>(
    resume
      ? {
          goals: resume.plan.goals,
          tasks: resume.plan.tasks,
          items: resume.plan.items,
          milestones: resume.plan.milestones,
          workload: resume.workload,
          summary: resume.summary,
          warnings: resume.warnings,
          source: resume.source,
          notes: resume.notes,
        }
      : null,
  );

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setItem = (i: number, patch: Partial<ItemForm>) => set("items", form.items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const err = (k: string) => (errors[k] ? <p className="mt-1 text-xs text-danger">{errors[k]}</p> : null);
  const words = wordsFor(form);
  const room = Math.max(0, Math.floor(Number(form.targetValue) - Number(form.startValue || 0)));
  const countsUp = form.direction === "increase" && Number.isInteger(Number(form.targetValue)) && room > 0;

  function stepValid(): boolean {
    const e: Record<string, string> = {};
    if (step === 0) {
      if (!form.title.trim()) e.title = "Name your goal";
    }
    if (step === 1) {
      if (!form.unit.trim()) e.unit = "What will you measure?";
      if (form.targetValue === "") e.targetValue = "Set a target";
      else if (Number(form.targetValue) === Number(form.startValue || 0)) e.targetValue = "The target must differ from the starting value";
      if (form.targetDate <= form.startDate) e.targetDate = "Target date must be after the start";
    }
    if (step === 2) {
      if (form.items.length > room) e.items = `The goal is ${room} ${form.unit}, so list ${room} or fewer.`;
      form.items.forEach((it, i) => {
        if (it.size !== "" && !(Number(it.size) > 0)) e[`items.${i}.size`] = `Leave empty or enter the number of ${words.size}`;
        if (it.startDate && it.endDate && it.endDate < it.startDate) e[`items.${i}.endDate`] = "Finish must be after the start";
        for (const d of [it.startDate, it.endDate]) if (d && (d < form.startDate || d > form.targetDate)) e[`items.${i}.startDate`] = "Dates must fall inside the goal's dates";
      });
    }
    if (step === 3) {
      const m = Number(form.sessionMinutes);
      if (form.sessionMinutes !== "" && m !== 0 && !(m >= 5 && m <= 480)) e.sessionMinutes = "Leave empty or enter 5 to 480 minutes";
      if (form.sizePerDay !== "" && Number(form.sizePerDay) < 0) e.sizePerDay = "Leave empty or enter a positive number";
      if (form.finishBy && (form.finishBy < form.startDate || form.finishBy > form.targetDate)) e.finishBy = "Pick a date between the start and target dates";
      if (form.estimatedHours !== "" && Number(form.estimatedHours) < 0) e.estimatedHours = "Leave empty or enter hours";
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function generate() {
    if (!stepValid()) return;
    setError(null);
    start(async () => {
      const res = await draftPlanAction(
        {
          ...form,
          milestones: form.milestones.filter((m) => m.title.trim()).map((m) => ({ title: m.title, weight: Number(m.weight) || 1 })),
          // Every day ticked is the same as the default; send them anyway so the plan keeps them.
          activeDays: form.activeDays,
          items: form.items,
        },
        suggestionId ?? undefined,
      );
      if (!res.ok) {
        setError(res.error);
        setErrors(res.fieldErrors ?? {});
        return;
      }
      const d = res.data!;
      setSuggestionId(d.suggestionId);
      const items = d.plan.items.map((i) => ({ ...i, sizeUnit: i.sizeUnit, startDate: i.startDate, dueDate: i.dueDate }));
      setPlan({
        goals: d.plan.goals.map((g) => ({ ...g, include: true })),
        tasks: d.plan.tasks.map((t) => ({ ...t, include: true })),
        items,
        milestones: d.plan.milestones,
        workload: d.plan.workload,
        summary: d.plan.summary,
        warnings: d.plan.warnings,
        source: d.source,
        notes: d.notes,
      });
      setStep(4);
    });
  }

  function approve() {
    if (!plan) return;
    if (!suggestionId) {
      setError("Generate the plan again before approving it.");
      return;
    }
    setError(null);
    start(async () => {
      const res = await applyPlanAction(suggestionId, {
        category: form.category,
        description: [form.outcome, form.description].filter(Boolean).join("\n\n"),
        goals: plan.goals,
        milestones: plan.milestones,
        items: plan.items,
        settings: {
          sizeUnit: form.sizeUnit,
          sessionMinutes: Number(form.sessionMinutes) >= 5 ? Number(form.sessionMinutes) : null,
          activeDays: form.activeDays,
          finishBy: form.finishBy || null,
          sizePerDay: Number(form.sizePerDay) > 0 ? Number(form.sizePerDay) : null,
          weeksForMonths: Number(form.weeksForMonths),
          includeHalves: form.includeHalves,
          dailyAction: form.dailyAction,
          estimatedHours: Number(form.estimatedHours) > 0 ? Number(form.estimatedHours) : null,
        },
        tasks: plan.tasks,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      router.push(`/goals/${res.data!.rootId}`);
    });
  }

  const toggleGoal = (key: string, include: boolean) =>
    setPlan((p) => {
      if (!p) return p;
      // Excluding a goal excludes its descendants; including one includes its ancestors.
      const desc = new Set<string>([key]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const g of p.goals) if (g.parentKey && desc.has(g.parentKey) && !desc.has(g.key)) (desc.add(g.key), (grew = true));
      }
      const anc = new Set<string>();
      let cur = p.goals.find((g) => g.key === key)?.parentKey;
      while (cur) {
        anc.add(cur);
        cur = p.goals.find((g) => g.key === cur)?.parentKey ?? null;
      }
      return {
        ...p,
        goals: p.goals.map((g) => (include ? (g.key === key || anc.has(g.key) ? { ...g, include: true } : g) : desc.has(g.key) ? { ...g, include: false } : g)),
        tasks: include ? p.tasks : p.tasks.map((t) => (desc.has(t.goalKey) ? { ...t, include: false } : t)),
      };
    });

  return (
    <div className="space-y-4">
      <ol className="flex flex-wrap gap-1.5 text-sm" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              disabled={i > step || pending}
              onClick={() => setStep(i)}
              aria-current={i === step ? "step" : undefined}
              className={cn(
                "rounded-full border px-3 py-1",
                i === step ? "border-accent bg-accent text-accent-fg" : i < step ? "border-accent text-accent" : "border-border text-muted",
              )}
            >
              {i + 1}. {s}
            </button>
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <Card className="space-y-4">
          <h2 className="font-semibold">1. Define the desired outcome</h2>
          <Field label="Goal name" htmlFor="w-title">
            <Input id="w-title" value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Read 12 books in 2027" />
            {err("title")}
          </Field>
          <Field label="What does success look like? (optional)" htmlFor="w-outcome" hint="Be concrete: what will be true when you're done?">
            <Textarea id="w-outcome" rows={2} value={form.outcome} onChange={(e) => set("outcome", e.target.value)} />
            {err("outcome")}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category" htmlFor="w-cat">
              <Select id="w-cat" value={form.category} onChange={(e) => set("category", e.target.value as GoalCategory)}>
                {GOAL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {titleCase(c)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Why it matters (optional)" htmlFor="w-desc">
              <Input id="w-desc" value={form.description} onChange={(e) => set("description", e.target.value)} />
            </Field>
          </div>
        </Card>
      ) : null}

      {step === 1 ? (
        <Card className="space-y-4">
          <h2 className="font-semibold">2. Make it measurable</h2>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="Unit" htmlFor="w-unit" hint="books, workouts, courses, $, kg…">
              <Input id="w-unit" value={form.unit} onChange={(e) => set("unit", e.target.value)} />
              {err("unit")}
            </Field>
            <Field label="Better when" htmlFor="w-dir">
              <Select id="w-dir" value={form.direction} onChange={(e) => set("direction", e.target.value as "increase" | "decrease")}>
                <option value="increase">Higher (grow)</option>
                <option value="decrease">Lower (reduce)</option>
              </Select>
              {err("direction")}
            </Field>
            <Field label="Starting value" htmlFor="w-sv">
              <Input id="w-sv" type="number" step="any" value={form.startValue} onChange={(e) => set("startValue", e.target.value)} />
            </Field>
            <Field label="Target value" htmlFor="w-tv">
              <Input id="w-tv" type="number" step="any" value={form.targetValue} onChange={(e) => set("targetValue", e.target.value)} />
              {err("targetValue")}
            </Field>
            <Field label="Start date" htmlFor="w-sd">
              <Input id="w-sd" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </Field>
            <Field label="Target date" htmlFor="w-td">
              <Input id="w-td" type="date" value={form.targetDate} onChange={(e) => set("targetDate", e.target.value)} />
              {err("targetDate")}
            </Field>
          </div>
        </Card>
      ) : null}

      {step === 2 ? (
        <div className="space-y-4">
          {countsUp ? (
            <Card className="space-y-3">
              <h2 className="font-semibold">3. {words.items} (optional)</h2>
              <p className="text-sm text-muted">
                Add any of the {room} {form.unit} you already know, all of them, or none. Every field is optional: with a {words.size.replace(/s$/, "")} count GoalFlow plans {words.size} per day and week, with dates it keeps them. A {words.item} only counts as finished when you mark it finished.
              </p>
              {form.items.map((it, i) => (
                <div key={i} className="grid gap-2 rounded-lg border border-border p-2 sm:grid-cols-[1fr_1fr_6rem_9rem_9rem_7rem_auto] sm:items-end">
                  <Field label={`${words.item.charAt(0).toUpperCase()}${words.item.slice(1)} ${i + 1}`} htmlFor={`it-t-${i}`}>
                    <Input id={`it-t-${i}`} value={it.title} placeholder="Title (optional)" onChange={(e) => setItem(i, { title: e.target.value })} />
                  </Field>
                  <Field label={words.creator} htmlFor={`it-c-${i}`}>
                    <Input id={`it-c-${i}`} value={it.creator} onChange={(e) => setItem(i, { creator: e.target.value })} />
                  </Field>
                  <Field label={titleCase(words.size)} htmlFor={`it-s-${i}`}>
                    <Input id={`it-s-${i}`} type="number" min="1" value={it.size} onChange={(e) => setItem(i, { size: e.target.value })} />
                    {err(`items.${i}.size`)}
                  </Field>
                  <Field label="Start" htmlFor={`it-sd-${i}`}>
                    <Input id={`it-sd-${i}`} type="date" min={form.startDate} max={form.targetDate} value={it.startDate} onChange={(e) => setItem(i, { startDate: e.target.value })} />
                    {err(`items.${i}.startDate`)}
                  </Field>
                  <Field label="Finish by" htmlFor={`it-ed-${i}`}>
                    <Input id={`it-ed-${i}`} type="date" min={form.startDate} max={form.targetDate} value={it.endDate} onChange={(e) => setItem(i, { endDate: e.target.value })} />
                    {err(`items.${i}.endDate`)}
                  </Field>
                  <Field label="Priority" htmlFor={`it-p-${i}`}>
                    <Select id={`it-p-${i}`} value={it.priority} onChange={(e) => setItem(i, { priority: e.target.value as ItemForm["priority"] })}>
                      {PRIORITIES.map((p) => (
                        <option key={p} value={p}>
                          {titleCase(p)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Button size="md" variant="ghost" aria-label={`Remove ${words.item} ${i + 1}`} onClick={() => set("items", form.items.filter((_, j) => j !== i))}>
                    <Trash2 size={16} />
                  </Button>
                </div>
              ))}
              {err("items")}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={form.items.length >= room}
                  onClick={() => set("items", [...form.items, { title: "", creator: "", size: "", startDate: "", endDate: "", priority: "medium" }])}
                >
                  <Plus size={14} /> Add {words.item}
                </Button>
                <span className="text-xs text-muted">
                  {form.items.length} of {room} listed{form.items.length < room ? `; the other ${room - form.items.length} are planned without details` : ""}.
                </span>
              </div>
              {!words.reading ? (
                <Field label="Size unit (optional)" htmlFor="w-su" hint="What an item's size is measured in, e.g. lessons, km, hours." className="max-w-xs">
                  <Input id="w-su" value={form.sizeUnit} onChange={(e) => set("sizeUnit", e.target.value)} placeholder="units" />
                </Field>
              ) : null}
            </Card>
          ) : (
            <Card>
              <h2 className="font-semibold">3. Details</h2>
              <p className="mt-1 text-sm text-muted">This goal is measured as an amount, so it is spread evenly over your chosen days. Add milestones below if you like.</p>
            </Card>
          )}
          <Card className="space-y-3">
            <h3 className="font-semibold">Milestones (optional)</h3>
            <p className="text-sm text-muted">Weights express importance; they don&apos;t need to add up to 100.{aiEnabled ? " The AI can suggest milestones too." : ""}</p>
            {form.milestones.map((m, i) => (
              <div key={i} className="flex items-end gap-2">
                <Field label={`Milestone ${i + 1}`} htmlFor={`ms-${i}`} className="flex-1">
                  <Input
                    id={`ms-${i}`}
                    value={m.title}
                    onChange={(e) => set("milestones", form.milestones.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                  />
                </Field>
                <Field label="Weight" htmlFor={`msw-${i}`} className="w-24">
                  <Input
                    id={`msw-${i}`}
                    type="number"
                    min="0.1"
                    step="0.1"
                    value={m.weight}
                    onChange={(e) => set("milestones", form.milestones.map((x, j) => (j === i ? { ...x, weight: e.target.value } : x)))}
                  />
                </Field>
                <Button size="md" variant="ghost" aria-label="Remove milestone" onClick={() => set("milestones", form.milestones.filter((_, j) => j !== i))}>
                  <Trash2 size={16} />
                </Button>
              </div>
            ))}
            <Button size="sm" onClick={() => set("milestones", [...form.milestones, { title: "", weight: "1" }])}>
              <Plus size={14} /> Add milestone
            </Button>
          </Card>
        </div>
      ) : null}

      {step === 3 ? (
        <Card className="space-y-4">
          <h2 className="font-semibold">4. Your schedule (all optional)</h2>
          <p className="text-sm text-muted">
            Leave anything empty. With only the goal, you get {countsUp ? `${form.unit} per quarter and month` : "even targets"}; add {words.reading ? "minutes" : "time"} for time targets, or {words.size} per day for amounts.
          </p>
          <fieldset>
            <legend className="mb-1 text-sm font-medium">{words.days}</legend>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((d, i) => {
                const n = i + 1;
                const on = form.activeDays.includes(n);
                return (
                  <label key={d} className={cn("flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-sm", on ? "border-accent bg-accent text-accent-fg" : "border-border text-muted")}>
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={on}
                      onChange={(e) => set("activeDays", e.target.checked ? [...form.activeDays, n].sort() : form.activeDays.filter((x) => x !== n))}
                    />
                    {d}
                  </label>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-muted">{form.activeDays.length ? `${form.activeDays.length} days a week.` : "No days picked: your working days from Settings are used."}</p>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={`${words.minutes} (minutes)`} htmlFor="w-min" hint="e.g. 30 or 45">
              <Input id="w-min" type="number" min="5" max="480" value={form.sessionMinutes} onChange={(e) => set("sessionMinutes", e.target.value)} />
              {err("sessionMinutes")}
            </Field>
            <Field label={`Target ${words.size} per day`} htmlFor="w-spd" hint={countsUp ? `Used for ${words.items.toLowerCase()} with a known size` : undefined}>
              <Input id="w-spd" type="number" min="1" step="any" value={form.sizePerDay} onChange={(e) => set("sizePerDay", e.target.value)} />
              {err("sizePerDay")}
            </Field>
            <Field label="Preferred completion date" htmlFor="w-fin" hint="Finish early to leave a buffer.">
              <Input id="w-fin" type="date" min={form.startDate} max={form.targetDate} value={form.finishBy} onChange={(e) => set("finishBy", e.target.value)} />
              {err("finishBy")}
            </Field>
            <Field label="Total effort (hours)" htmlFor="w-hours" hint="Optional. Worked out from the time per day when empty.">
              <Input id="w-hours" type="number" min="1" value={form.estimatedHours} onChange={(e) => set("estimatedHours", e.target.value)} />
              {err("estimatedHours")}
            </Field>
            <Field label="Daily task title (optional)" htmlFor="w-act">
              <Input id="w-act" value={form.dailyAction} onChange={(e) => set("dailyAction", e.target.value)} placeholder={words.reading ? "e.g. Evening reading" : "e.g. Practice"} />
            </Field>
            <Field label="Weekly targets and daily tasks for" htmlFor="w-wk" hint="Keeps the plan reviewable; recalculate later for more.">
              <Select id="w-wk" value={form.weeksForMonths} onChange={(e) => set("weeksForMonths", e.target.value)}>
                <option value="0">No weekly goals yet</option>
                <option value="1">The first month</option>
                <option value="2">The first 2 months</option>
                <option value="3">The first 3 months</option>
              </Select>
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.includeHalves} onChange={(e) => set("includeHalves", e.target.checked)} /> Add six-month goals between the year and its quarters
          </label>
          <label className={cn("flex items-center gap-2 text-sm", !aiEnabled && "text-muted")}>
            <input type="checkbox" checked={form.useAi} disabled={!aiEnabled} onChange={(e) => set("useAi", e.target.checked)} />
            <Sparkles size={14} /> Let the AI assistant suggest milestones, clearer titles and first-week actions
            {!aiEnabled ? <Badge tone="warn">not configured</Badge> : null}
          </label>
        </Card>
      ) : null}

      {step === 4 && plan ? (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">5. Review and approve your plan</h2>
              <Badge tone={plan.source === "ai" ? "accent" : "neutral"}>{plan.source === "ai" ? "AI-assisted" : "Built-in planner"}</Badge>
            </div>
            {plan.summary.length ? (
              <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[7rem_1fr]" aria-label="Breakdown summary">
                {plan.summary.map((l) => (
                  <div key={l.level} className="contents">
                    <dt className="font-medium">{LEVEL_WORD[l.level] ?? l.level}</dt>
                    <dd className="text-muted">{l.text}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {plan.warnings.length ? (
              <ul role="status" className="mt-3 list-disc space-y-0.5 rounded-lg bg-warn-soft p-3 pl-7 text-sm">
                {plan.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            ) : null}
            {plan.workload ? (
              <div className={cn("mt-3 rounded-lg p-3 text-sm", plan.workload.fits ? "bg-ok-soft" : "bg-danger-soft text-danger")}>
                <p className="font-medium">{plan.workload.fits ? "Workload fits your availability" : "Workload exceeds your availability"}</p>
                <p className="mt-0.5">{plan.workload.message}</p>
              </div>
            ) : null}
            {plan.notes.length ? (
              <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-muted">
                {plan.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            ) : null}
            <p className="mt-3 text-sm text-muted">
              No goals or tasks are created yet. This draft is saved under Suggestions, so you can finish it later. Edit titles and targets, untick anything you don&apos;t want, then approve. {plan.goals.filter((g) => g.include).length} goals and{" "}
              {plan.tasks.filter((t) => t.include).length} tasks will be created.
            </p>
          </Card>

          {plan.items.length ? (
            <Card>
              <h3 className="mb-2 font-semibold">{words.items}</h3>
              <ul className="divide-y divide-border text-sm">
                {plan.items.map((it, i) => (
                  <li key={it.key} className="flex flex-wrap items-center gap-2 py-1.5">
                    <Input
                      aria-label={`${words.item} ${i + 1} title`}
                      className="h-8 min-w-40 flex-1"
                      value={it.title}
                      onChange={(e) => setPlan({ ...plan, items: plan.items.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })}
                    />
                    {it.creator ? <span className="text-muted">{it.creator}</span> : null}
                    <span className="text-xs text-muted">
                      {it.startDate} → {it.dueDate}
                      {it.size ? ` · ${it.size} ${it.sizeUnit}` : ""}
                      {it.fixedDates ? " · your dates" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {plan.milestones.length ? (
            <Card>
              <h3 className="mb-2 font-semibold">Milestones</h3>
              <ul className="space-y-2">
                {plan.milestones.map((m, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <Input
                      aria-label={`Milestone ${i + 1}`}
                      value={m.title}
                      onChange={(e) => setPlan({ ...plan, milestones: plan.milestones.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })}
                    />
                    <Input
                      aria-label={`Milestone ${i + 1} weight`}
                      type="number"
                      className="w-24"
                      value={m.weight}
                      onChange={(e) => setPlan({ ...plan, milestones: plan.milestones.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) || 1 } : x)) })}
                    />
                    <Button variant="ghost" aria-label="Remove" onClick={() => setPlan({ ...plan, milestones: plan.milestones.filter((_, j) => j !== i) })}>
                      <Trash2 size={14} />
                    </Button>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card>
            <h3 className="mb-2 font-semibold">Goal breakdown</h3>
            <ul className="space-y-1.5">
              {plan.goals.map((g) => {
                const depth = g.level === "year" ? 0 : g.level === "half" ? 1 : g.level === "quarter" ? (plan.goals.some((x) => x.level === "half") ? 2 : 1) : g.level === "month" ? (plan.goals.some((x) => x.level === "half") ? 3 : 2) : plan.goals.some((x) => x.level === "half") ? 4 : 3;
                return (
                  <li key={g.key} className={cn("rounded-lg p-1.5", !g.include && "opacity-50")} style={{ paddingLeft: `${depth * 14}px` }}>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={g.include}
                        disabled={g.parentKey === null}
                        onChange={(e) => toggleGoal(g.key, e.target.checked)}
                        aria-label={`Include ${g.title}`}
                      />
                      <Badge tone="info" className="w-20 justify-center">
                        {GOAL_LEVEL_LABEL[g.level].split(" ")[0]}
                      </Badge>
                      <Input
                        aria-label={`${g.level} title`}
                        className="h-8 min-w-48 flex-1"
                        value={g.title}
                        onChange={(e) => setPlan({ ...plan, goals: plan.goals.map((x) => (x.key === g.key ? { ...x, title: e.target.value } : x)) })}
                      />
                      <span className="text-xs text-muted">
                        {g.startDate} → {g.targetDate}
                      </span>
                      <label className="flex items-center gap-1 text-xs text-muted">
                        target
                        <Input
                          type="number"
                          step="any"
                          className="h-8 w-20"
                          value={g.targetValue}
                          onChange={(e) => setPlan({ ...plan, goals: plan.goals.map((x) => (x.key === g.key ? { ...x, targetValue: Number(e.target.value) } : x)) })}
                        />
                        {g.unit}
                      </label>
                      {g.estimatedHours ? <span className="text-xs text-muted">{g.estimatedHours}h</span> : null}
                    </div>
                    {g.description ? <p className="mt-0.5 pl-6 text-xs text-muted">{g.description}</p> : null}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card>
            <h3 className="mb-2 font-semibold">Daily tasks</h3>
            {plan.tasks.length ? (
              <>
                <ul className="space-y-1.5">
                  {(showAllTasks ? plan.tasks : plan.tasks.slice(0, 14)).map((t, i) => (
                    <li key={t.key} className={cn("flex flex-wrap items-center gap-2", !t.include && "opacity-50")}>
                      <input
                        type="checkbox"
                        checked={t.include}
                        onChange={(e) => setPlan({ ...plan, tasks: plan.tasks.map((x, j) => (j === i ? { ...x, include: e.target.checked } : x)) })}
                        aria-label={`Include ${t.title}`}
                      />
                      <Input
                        aria-label="Task title"
                        className="h-8 min-w-48 flex-1"
                        value={t.title}
                        onChange={(e) => setPlan({ ...plan, tasks: plan.tasks.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })}
                      />
                      <Input
                        aria-label="Date"
                        type="date"
                        className="h-8 w-40"
                        value={t.date}
                        onChange={(e) => setPlan({ ...plan, tasks: plan.tasks.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)) })}
                      />
                      <Input
                        aria-label="Minutes"
                        type="number"
                        placeholder="min"
                        className="h-8 w-20"
                        value={t.estimatedMinutes ?? ""}
                        onChange={(e) =>
                          setPlan({ ...plan, tasks: plan.tasks.map((x, j) => (j === i ? { ...x, estimatedMinutes: Number(e.target.value) >= 5 ? Math.round(Number(e.target.value)) : null } : x)) })
                        }
                      />
                      <Select
                        aria-label="Priority"
                        className="h-8 w-28"
                        value={t.priority}
                        onChange={(e) => setPlan({ ...plan, tasks: plan.tasks.map((x, j) => (j === i ? { ...x, priority: e.target.value as DraftTask["priority"] } : x)) })}
                      >
                        {PRIORITIES.map((p) => (
                          <option key={p} value={p}>
                            {titleCase(p)}
                          </option>
                        ))}
                      </Select>
                    </li>
                  ))}
                </ul>
                {plan.tasks.length > 14 ? (
                  <Button size="sm" variant="ghost" className="mt-2" onClick={() => setShowAllTasks((v) => !v)}>
                    {showAllTasks ? "Show fewer" : `Show all ${plan.tasks.length} tasks`}
                  </Button>
                ) : null}
              </>
            ) : (
              <p className="text-sm text-muted">No daily tasks proposed. You can add tasks after saving.</p>
            )}
          </Card>
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-danger">
          {error}
          {Object.keys(errors).length ? (
            <ul className="mt-1 list-disc pl-5 text-xs">
              {Object.entries(errors).map(([k, v]) => (
                <li key={k}>
                  {k}: {v}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="flex justify-between gap-2">
        <Button disabled={step === 0 || pending} onClick={() => setStep((s) => s - 1)}>
          Back
        </Button>
        {step < 3 ? (
          <Button variant="primary" onClick={() => stepValid() && setStep((s) => s + 1)}>
            Next
          </Button>
        ) : step === 3 ? (
          <Button variant="primary" disabled={pending} onClick={generate}>
            {pending ? "Building plan…" : "Generate plan"}
          </Button>
        ) : (
          <Button variant="primary" disabled={pending} onClick={approve}>
            {pending ? "Saving…" : "Approve and create"}
          </Button>
        )}
      </div>
    </div>
  );
}
