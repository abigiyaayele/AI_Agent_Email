import { DateTime } from "luxon";
import { PRIORITY_RANK, type Direction, type GoalCategory, type GoalLevel, type Priority } from "@/lib/constants";
import { addDays, eachDate, isoWeekday } from "./periods";

/**
 * Smart goal breakdown.
 *
 * A yearly (or any long) goal is split into calendar quarters (optionally halves), calendar months,
 * near-term ISO weeks and daily tasks. What the plan measures at each level depends on what the
 * person told us, and every detail is optional:
 *
 * - only the goal ("12 books"): counts per quarter and month, optional sessions per week/day;
 * - item sizes ("Dune, 412 pages") or a daily amount ("20 pages a day"): page targets per day,
 *   week and month, with each item given time in proportion to its size;
 * - a daily duration ("30 minutes"): time targets per day and week;
 * - both: both targets, plus the reading speed they imply.
 *
 * Counts (books) only move when the person marks an item finished. Daily and weekly targets are
 * work (pages, minutes, sessions) that feeds those items. Nothing here is saved; the person
 * reviews the draft first. The same function recalculates an existing plan from `today` with the
 * progress made so far (see `currentValue` and the items' `done` / `progress`).
 */

export type PlanItemInput = {
  /** Stable key; a saved item's id when recalculating. */
  key?: string;
  title?: string;
  /** Author, instructor, etc. */
  creator?: string;
  /** Size in `sizeUnit`, e.g. total pages. Empty or 0 means unknown. */
  size?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  priority?: Priority;
  /** Already finished (only when recalculating). */
  done?: boolean;
  /** Amount already done of this item, e.g. pages read (only when recalculating). */
  progress?: number | null;
};

export type BreakdownInput = {
  title: string;
  description?: string;
  category: GoalCategory;
  outcome?: string;
  unit: string;
  direction: Direction;
  startValue: number;
  targetValue: number;
  startDate: string;
  targetDate: string;
  /** Total effort in hours, if the person has an estimate. */
  estimatedHours?: number | null;
  /** Weighted milestones on the yearly goal. */
  milestones: { title: string; weight: number; dueDate?: string | null }[];
  /** Legacy: sessions per week. Preferred days (`activeDays`) replace it. */
  sessionsPerWeek?: number | null;
  /** Minutes per day of work, e.g. 30 minutes of reading. Optional. */
  sessionMinutes?: number | null;
  /** Title for daily tasks; generated from the item when empty. */
  dailyAction?: string;
  /** Generate weekly goals and daily tasks for this many months, from the current month. */
  weeksForMonths: number;
  /** Specific items (books, courses, projects). Any number up to the target, or none. */
  items?: PlanItemInput[];
  /** Unit of an item's size, e.g. "pages". */
  sizeUnit?: string;
  /** Preferred days (ISO weekday 1 = Monday … 7 = Sunday). Defaults to the person's working days. */
  activeDays?: number[] | null;
  /** Finish the work by this date (on or before the target date) to leave a buffer. */
  finishBy?: string | null;
  /** Target amount per active day, e.g. 20 pages a day. */
  sizePerDay?: number | null;
  /** Add six-month goals between the year and its quarters. */
  includeHalves?: boolean;
  /** Recalculating: the value reached so far (defaults to the start value). */
  currentValue?: number | null;
};

export type DraftTask = {
  key: string;
  goalKey: string;
  title: string;
  date: string;
  estimatedMinutes: number | null;
  priority: Priority;
  /** Planned amount of work in the plan's size unit (e.g. 10 pages), if known. */
  amount: number | null;
  /** The item this work is for. */
  itemKey: string | null;
};

export type DraftGoal = {
  key: string;
  parentKey: string | null;
  level: GoalLevel;
  title: string;
  description: string;
  startDate: string;
  targetDate: string;
  targetValue: number;
  startValue: number;
  unit: string;
  direction: Direction;
  estimatedHours: number;
  /** numeric: cumulative count/amount. tasks: progress from the period's daily tasks. */
  metricType: "numeric" | "tasks";
};

export type DraftItem = {
  key: string;
  title: string;
  creator: string;
  size: number | null;
  /** True when the size was not given (for an unspecified item's share of time). */
  sizeAssumed: boolean;
  sizeUnit: string;
  startDate: string;
  dueDate: string;
  priority: Priority;
  /** Active days given to this item. */
  days: number;
  /** Planned amount per active day, when the size is known. */
  perDay: number | null;
  /** True when the person picked the dates. */
  fixedDates: boolean;
  /** Placeholder for an item the person hasn't named; never saved as an item. */
  placeholder: boolean;
  done: boolean;
  progress: number | null;
};

export type BreakdownScenario = "count" | "size" | "time" | "size_time" | "amount";

export type DraftPlan = {
  goals: DraftGoal[];
  milestones: BreakdownInput["milestones"];
  tasks: DraftTask[];
  /** Named items with their schedule (placeholders are left out). */
  items: DraftItem[];
  scenario: BreakdownScenario;
  /** One plain line per level: what to do each year, quarter, month, week and day. */
  summary: { level: "year" | "half" | "quarter" | "month" | "week" | "day"; text: string }[];
  /** Problems the person should know about (unrealistic pace, dates that don't fit, …). */
  warnings: string[];
  workload: {
    requiredHours: number;
    plannedHoursPerWeek: number;
    weeks: number;
    capacityHours: number;
    fits: boolean;
    message: string;
  };
};

type Capacity = { workingDays: number[]; availableHoursPerDay: number; maxDailyHours: number };

/** Largest count of items handled one by one; bigger amounts (e.g. $5,000) are spread linearly. */
export const MAX_COUNT_ITEMS = 1000;
/** Daily tasks are proposed for at most this many days, so a plan stays reviewable. */
export const MAX_PLAN_TASKS = 120;
/** Above this many pages an hour, a reading plan is flagged as probably too fast. */
export const FAST_PAGES_PER_HOUR = 60;

const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(round(v, 1)));

/** "books" → "book" when there is one of them. Keeps unknown words as they are. */
export function unitFor(unit: string, n: number): string {
  const u = unit.trim();
  if (Math.abs(n) !== 1 || !u) return u;
  if (/ies$/i.test(u)) return u.replace(/ies$/i, "y");
  if (/(ch|sh|x|ss)es$/i.test(u)) return u.replace(/es$/i, "");
  if (/[^s]s$/i.test(u)) return u.slice(0, -1);
  return u;
}

function singularTitle(unit: string): string {
  const s = unitFor(unit || "item", 1);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Reading goals get reading words; everything else gets neutral ones. */
function isReading(input: BreakdownInput): boolean {
  return /\b(book|books|page|pages|chapter|chapters|novel|novels|read|reading)\b/i.test(`${input.unit} ${input.sizeUnit ?? ""} ${input.title}`);
}

function hours(minutes: number): string {
  if (minutes < 60) return `${fmt(minutes)} min`;
  const h = round(minutes / 60, 1);
  return `${fmt(h)} ${h === 1 ? "hour" : "hours"}`;
}

const maxDate = (a: string, b: string) => (a > b ? a : b);
const minDate = (a: string, b: string) => (a < b ? a : b);

type Period = { level: GoalLevel; key: string; label: string; start: string; end: string; parentKey: string | null };

/** Calendar periods (halves, quarters, months) intersected with [start, end]. */
function calendarPeriods(start: string, end: string, months: 1 | 3 | 6, level: GoalLevel, label: (d: DateTime) => string, keyOf: (d: DateTime) => string): Period[] {
  const out: Period[] = [];
  let d = DateTime.fromISO(start, { zone: "UTC" }).startOf("month");
  d = d.set({ month: Math.floor((d.month - 1) / months) * months + 1 });
  const last = DateTime.fromISO(end, { zone: "UTC" });
  let guard = 0;
  while (d <= last && guard++ < 200) {
    const pEnd = d.plus({ months }).minus({ days: 1 });
    const a = maxDate(d.toISODate()!, start);
    const b = minDate(pEnd.toISODate()!, end);
    if (a <= b) out.push({ level, key: keyOf(d), label: label(d), start: a, end: b, parentKey: null });
    d = d.plus({ months });
  }
  return out;
}

type ScheduledUnit = {
  key: string;
  /** Index into the named items, or -1 for a placeholder. */
  itemIndex: number;
  start: string;
  due: string;
  /** Work per active day: date → amount (null when the size is unknown). */
  work: Map<string, number | null>;
};

/**
 * Split `size` over `n` days in whole units that add up exactly to `size`
 * (e.g. 100 pages over 3 days → 33, 33, 34).
 */
export function splitWhole(size: number, n: number): number[] {
  if (n <= 0) return [];
  const whole = Number.isInteger(size);
  const out: number[] = [];
  let prev = 0;
  for (let i = 1; i <= n; i++) {
    const cum = whole ? Math.floor((i * size) / n) : round((i * size) / n, 2);
    out.push(whole ? cum - prev : round(cum - prev, 2));
    prev = cum;
  }
  return out;
}

export function generateBreakdown(input: BreakdownInput, cap: Capacity, today: string): DraftPlan {
  const warnings: string[] = [];
  const reading = isReading(input);
  const sizeUnit = (input.sizeUnit ?? "").trim() || (reading ? "pages" : "units");
  const minutes = input.sessionMinutes && input.sessionMinutes > 0 ? input.sessionMinutes : null;
  const perDayTarget = input.sizePerDay && input.sizePerDay > 0 ? input.sizePerDay : null;
  const s = input.startDate;
  const e = input.targetDate;
  // Work is planned from today (or the start date, if later) …
  const from = today > s && today <= e ? today : s;
  // … to the preferred finish date, if it is inside the window.
  let to = e;
  if (input.finishBy) {
    if (input.finishBy >= from && input.finishBy <= e) to = input.finishBy;
    else warnings.push(`The preferred completion date ${input.finishBy} is outside ${from} – ${e}, so the plan uses ${e}.`);
  }

  // Preferred days, else working days, else every day.
  let weekdays = (input.activeDays?.length ? input.activeDays : cap.workingDays).filter((d) => d >= 1 && d <= 7);
  if (!weekdays.length) weekdays = [1, 2, 3, 4, 5, 6, 7];
  const weekdaySet = new Set(weekdays);
  let activeDays = eachDate(from, to).filter((d) => weekdaySet.has(isoWeekday(d)));
  if (!activeDays.length) {
    warnings.push("None of your preferred days fall between the start and the completion date, so every day is used.");
    activeDays = eachDate(from, to);
  }
  const activeBetween = (a: string, b: string) => activeDays.filter((d) => d >= a && d <= b);

  const baseline = input.currentValue ?? input.startValue;
  const increase = input.direction === "increase";
  const span = input.targetValue - input.startValue;
  const remaining = increase ? input.targetValue - baseline : baseline - input.targetValue;
  if (remaining <= 0) warnings.push("This goal is already reached, so there is nothing left to schedule.");

  const allItems = (input.items ?? []).map((it, i) => ({
    key: it.key || `item${i}`,
    title: (it.title ?? "").trim() || `${singularTitle(input.unit)} ${i + 1}`,
    creator: (it.creator ?? "").trim(),
    size: it.size && it.size > 0 ? it.size : null,
    startDate: it.startDate || null,
    endDate: it.endDate || null,
    priority: it.priority ?? "medium",
    done: Boolean(it.done),
    progress: it.progress && it.progress > 0 ? it.progress : null,
    index: i,
  }));
  const openItems = allItems.filter((it) => !it.done);

  // Count mode: whole items (books, workouts) finished one at a time.
  const countMode =
    increase &&
    Number.isInteger(input.startValue) &&
    Number.isInteger(input.targetValue) &&
    Number.isInteger(baseline) &&
    (allItems.length > 0 || span <= MAX_COUNT_ITEMS);
  const remainingCount = countMode ? Math.max(0, remaining) : 0;
  if (countMode && openItems.length > remainingCount && remainingCount > 0) {
    warnings.push(`You listed ${openItems.length} open ${input.unit} but only ${remainingCount} remain in the goal; the extra ones are still scheduled.`);
  }

  // ---- schedule the work (count mode)
  const units: ScheduledUnit[] = [];
  const knownSizes = openItems.map((it) => (it.size !== null ? Math.max(0, it.size - (it.progress ?? 0)) : null)).filter((v): v is number => v !== null);
  const avgSize = knownSizes.length ? knownSizes.reduce((a, b) => a + b, 0) / knownSizes.length : null;
  const sized = knownSizes.length > 0;

  if (countMode && remainingCount > 0) {
    const placeholders = Math.max(0, remainingCount - openItems.length);
    type U = { key: string; itemIndex: number; size: number | null; priority: Priority; startDate: string | null; endDate: string | null };
    const pending: U[] = [
      ...openItems.map((it) => ({
        key: it.key,
        itemIndex: it.index,
        size: it.size !== null ? Math.max(0, it.size - (it.progress ?? 0)) : null,
        priority: it.priority,
        startDate: it.startDate,
        endDate: it.endDate,
      })),
      ...Array.from({ length: placeholders }, (_, j) => ({
        key: `extra${j}`,
        itemIndex: -1,
        size: null,
        priority: "medium" as Priority,
        startDate: null,
        endDate: null,
      })),
    ];
    const shareDays = Math.max(1, Math.floor(activeDays.length / Math.max(1, pending.length)));
    const daysFor = (size: number | null) => (size !== null && perDayTarget ? Math.max(1, Math.ceil(size / perDayTarget)) : shareDays);

    // Items with dates the person chose keep them (clamped to the plan window).
    const fixed = pending.filter((u) => u.startDate || u.endDate);
    const taken = new Set<string>();
    for (const u of fixed) {
      let a = u.startDate ? maxDate(u.startDate, from) : null;
      let b = u.endDate ? minDate(u.endDate, to) : null;
      if (u.endDate && u.endDate < from) {
        warnings.push(`"${allItems[u.itemIndex]?.title}" was due ${u.endDate}, before the plan starts, so it is due on ${from} instead.`);
        b = from;
      }
      if (a && !b) {
        const after = activeDays.filter((d) => d >= a!);
        b = after[Math.min(after.length, daysFor(u.size)) - 1] ?? to;
      }
      if (b && !a) {
        const before = activeDays.filter((d) => d <= b!);
        a = before[Math.max(0, before.length - daysFor(u.size))] ?? from;
      }
      if (a! > b!) a = b;
      const days = activeBetween(a!, b!);
      for (const d of days) taken.add(d);
      units.push({ key: u.key, itemIndex: u.itemIndex, start: a!, due: b!, work: workMap(days.length ? days : [b!], u.size) });
    }

    // Everything else shares the remaining active days, in priority order.
    const flexible = pending.filter((u) => !u.startDate && !u.endDate).sort((x, y) => PRIORITY_RANK[x.priority] - PRIORITY_RANK[y.priority]);
    let free = activeDays.filter((d) => !taken.has(d));
    if (!free.length && flexible.length) free = activeDays;
    if (flexible.length > free.length && free.length) {
      warnings.push(`${flexible.length} ${input.unit} in ${free.length} available days means finishing more than one a day. Consider fewer ${input.unit}, more days or a later date.`);
    }
    if (flexible.length && free.length) {
      let blocks: [number, number][] = [];
      if (sized && perDayTarget) {
        // Read at the chosen pace, one item after another.
        const need = flexible.map((u) => daysFor(u.size ?? avgSize));
        const total = need.reduce((a, b) => a + b, 0);
        if (total <= free.length) {
          let i = 0;
          blocks = need.map((n) => [i, (i += n) - 1]);
        } else {
          const totalSize = flexible.reduce((a, u) => a + (u.size ?? avgSize ?? 0), 0);
          warnings.push(
            `At ${fmt(perDayTarget)} ${sizeUnit} a day you would need ${total} days but only ${free.length} are available. ` +
              `Finishing on time needs about ${Math.ceil(totalSize / free.length)} ${sizeUnit} a day, so the plan uses that.`,
          );
        }
      }
      if (!blocks.length) {
        // Time in proportion to size only when every item's size is known; otherwise an even
        // number per month (12 books → one a month), with each item's pages spread over its days.
        if (flexible.every((u) => u.size !== null)) {
          const w = flexible.map((u) => u.size ?? 1);
          const W = w.reduce((a, b) => a + b, 0) || 1;
          let cum = 0;
          let startIdx = 0;
          blocks = w.map((wi, i) => {
            cum += wi;
            const last = i === w.length - 1 ? free.length - 1 : Math.round((cum / W) * free.length) - 1;
            const s0 = Math.min(startIdx, free.length - 1);
            const end = Math.max(s0, Math.min(free.length - 1, last));
            startIdx = end + 1;
            return [s0, end];
          });
        } else {
          blocks = evenBlocks(free, flexible.length);
        }
      }
      flexible.forEach((u, i) => {
        const [a, b] = blocks[i]!;
        const days = free.slice(a, b + 1);
        units.push({ key: u.key, itemIndex: u.itemIndex, start: days[0]!, due: days[days.length - 1]!, work: workMap(days, u.size) });
      });
    }
    units.sort((x, y) => x.due.localeCompare(y.due) || x.start.localeCompare(y.start));
  }

  function workMap(days: string[], size: number | null): Map<string, number | null> {
    const m = new Map<string, number | null>();
    if (size !== null) {
      const parts = splitWhole(size, days.length);
      days.forEach((d, i) => m.set(d, parts[i]!));
    } else if (perDayTarget) {
      days.forEach((d) => m.set(d, perDayTarget));
    } else {
      days.forEach((d) => m.set(d, null));
    }
    return m;
  }

  // ---- value reached by the end of a date
  const dueDates = units.map((u) => u.due).sort();
  const valueAt = (date: string): number => {
    if (date < from) return baseline;
    if (countMode) {
      const n = dueDates.filter((d) => d <= date).length;
      return Math.min(input.targetValue, baseline + n);
    }
    // Amount mode: linear over active days (money, weight, km).
    const done = activeDays.filter((d) => d <= date).length;
    const v = baseline + (input.targetValue - baseline) * Math.min(1, done / activeDays.length);
    return Number.isInteger(input.startValue) && Number.isInteger(input.targetValue) ? Math.round(v) : round(v, 2);
  };

  // Work per date (amount, item, minutes) for weekly targets and daily tasks.
  type DayWork = { date: string; amount: number | null; unit: ScheduledUnit | null };
  const dayWork = new Map<string, DayWork[]>();
  for (const u of units) {
    for (const [d, amount] of u.work) {
      dayWork.set(d, [...(dayWork.get(d) ?? []), { date: d, amount, unit: u }]);
    }
  }
  if (!countMode || remainingCount === 0) {
    for (const d of activeDays) dayWork.set(d, [{ date: d, amount: !countMode && perDayTarget ? perDayTarget : null, unit: null }]);
  }
  if (remaining <= 0) dayWork.clear();
  const amountOn = (d: string) => {
    const w = dayWork.get(d);
    if (!w) return null;
    const known = w.filter((x) => x.amount !== null);
    return known.length ? known.reduce((a, x) => a + x.amount!, 0) : null;
  };

  const hasSize = countMode ? sized || perDayTarget !== null : false;
  const scenario: BreakdownScenario = !countMode ? "amount" : hasSize && minutes ? "size_time" : hasSize ? "size" : minutes ? "time" : "count";

  // ---- effort
  const totalActive = activeDays.length;
  const derivedHours = minutes ? round((minutes * totalActive) / 60) : null;
  const totalHours = input.estimatedHours && input.estimatedHours > 0 ? input.estimatedHours : derivedHours ?? 0;
  const hoursIn = (a: string, b: string) => {
    if (!totalHours || !totalActive) return 0;
    return round(totalHours * (activeBetween(maxDate(a, from), b).length / totalActive));
  };

  // ---- goals
  const goals: DraftGoal[] = [];
  const unitLabel = input.unit;
  const root: DraftGoal = {
    key: "root",
    parentKey: null,
    level: "year",
    title: input.title,
    description: "",
    startDate: s,
    targetDate: e,
    targetValue: input.targetValue,
    startValue: input.startValue,
    unit: unitLabel,
    direction: input.direction,
    estimatedHours: totalHours,
    metricType: "numeric",
  };
  goals.push(root);

  const describe = (a: string, b: string): string => {
    const parts: string[] = [];
    if (countMode) {
      const finishing = units.filter((u) => u.due >= a && u.due <= b);
      const named = finishing.filter((u) => u.itemIndex >= 0).map((u) => allItems[u.itemIndex]!.title);
      if (finishing.length) {
        parts.push(`Finish ${finishing.length} ${unitFor(unitLabel, finishing.length)}${named.length ? `: ${named.join(", ")}${finishing.length > named.length ? ` and ${finishing.length - named.length} more` : ""}` : ""}.`);
      }
      const ongoing = units.filter((u) => u.start <= b && u.due >= a && u.itemIndex >= 0).map((u) => allItems[u.itemIndex]!.title);
      const carrying = ongoing.filter((t) => !named.includes(t));
      if (carrying.length) parts.push(`Keep going with ${carrying.join(", ")}.`);
    }
    const days = activeBetween(a, b);
    if (days.length) {
      const amounts = days.map(amountOn).filter((v): v is number => v !== null);
      const total = amounts.reduce((x, y) => x + y, 0);
      const bits = [`${days.length} ${reading ? "reading " : ""}day${days.length === 1 ? "" : "s"}`];
      if (amounts.length) bits.push(`${fmt(round(total, 1))} ${sizeUnit}`);
      if (minutes) bits.push(hours(minutes * days.length));
      parts.push(`Planned: ${bits.join(" · ")}.`);
    }
    return parts.join(" ");
  };

  const periodTitle = (label: string, a: string, b: string) => {
    const startV = valueAt(addDays(a, -1));
    const endV = valueAt(b);
    if (!countMode) return `${label}: reach ${fmt(endV)} ${unitLabel}`.trim();
    const k = endV - startV;
    if (k > 0) return `${label}: finish ${k} ${unitFor(unitLabel, k)} (${endV - input.startValue} of ${span})`;
    return `${label}: keep going (${endV - input.startValue} of ${span} ${unitLabel})`;
  };

  const toGoal = (p: Period, parentKey: string, metricType: "numeric" | "tasks" = "numeric"): DraftGoal => ({
    key: p.key,
    parentKey,
    level: p.level,
    title: periodTitle(p.label, p.start, p.end),
    description: describe(p.start, p.end),
    startDate: p.start,
    targetDate: p.end,
    startValue: valueAt(addDays(p.start, -1)),
    targetValue: valueAt(p.end),
    unit: unitLabel,
    direction: input.direction,
    estimatedHours: hoursIn(p.start, p.end),
    metricType,
  });

  // Periods that ended before the plan starts are skipped (nothing can be planned there).
  const live = (p: Period) => p.end >= from;
  const halves = input.includeHalves
    ? calendarPeriods(s, e, 6, "half", (d) => `H${d.month <= 6 ? 1 : 2} ${d.year}`, (d) => `h${d.year}-${d.month <= 6 ? 1 : 2}`).filter(live)
    : [];
  const quarters = calendarPeriods(s, e, 3, "quarter", (d) => `Q${Math.ceil(d.month / 3)} ${d.year}`, (d) => `q${d.year}-${Math.ceil(d.month / 3)}`).filter(live);
  const months = calendarPeriods(s, e, 1, "month", (d) => d.toFormat("LLLL yyyy"), (d) => `m${d.toFormat("yyyy-MM")}`).filter(live);
  const parentOf = (p: Period, parents: DraftGoal[], fallback: string) => parents.find((x) => x.startDate <= p.start && x.targetDate >= p.end)?.key ?? fallback;

  const halfGoals = halves.map((p) => toGoal(p, "root"));
  const quarterGoals = quarters.map((p) => toGoal(p, parentOf(p, halfGoals, "root")));
  const monthGoals = months.map((p) => toGoal(p, parentOf(p, quarterGoals, "root")));
  goals.push(...halfGoals, ...quarterGoals, ...monthGoals);

  // Weeks (ISO, cut at month ends so they fit their month) and daily tasks, near term only.
  const weekMonths = monthGoals.filter((m) => m.targetDate >= from).slice(0, Math.max(0, input.weeksForMonths));
  const weekGoals: DraftGoal[] = [];
  const tasks: DraftTask[] = [];
  let truncated = false;
  const verb = reading ? "Read" : "Work on";
  for (const m of weekMonths) {
    let a = maxDate(m.startDate, from);
    while (a <= m.targetDate) {
      const sunday = DateTime.fromISO(a, { zone: "UTC" }).endOf("week").toISODate()!;
      const b = minDate(sunday, m.targetDate);
      const days = activeBetween(a, b).filter((d) => dayWork.has(d));
      if (days.length) {
        const amounts = days.map(amountOn).filter((v): v is number => v !== null);
        const pages = amounts.length ? round(amounts.reduce((x, y) => x + y, 0), 1) : null;
        const label = `Week of ${DateTime.fromISO(a, { zone: "UTC" }).toFormat("d LLL")}`;
        const work =
          pages !== null && minutes
            ? `${reading ? "read " : ""}${fmt(pages)} ${sizeUnit} (${hours(minutes * days.length)})`
            : pages !== null
              ? `${reading ? "read " : ""}${fmt(pages)} ${sizeUnit}`
              : minutes
                ? `${reading ? "read" : "work"} for ${hours(minutes * days.length)} (${days.length} × ${minutes} min)`
                : `${days.length} ${reading ? "reading " : ""}session${days.length === 1 ? "" : "s"}`;
        const key = `w${a}`;
        weekGoals.push({
          key,
          parentKey: m.key,
          level: "week",
          title: `${label}: ${work}`,
          description: describe(a, b),
          startDate: a,
          targetDate: b,
          startValue: 0,
          targetValue: pages ?? (minutes ? minutes * days.length : days.length),
          unit: pages !== null ? sizeUnit : minutes ? "minutes" : "sessions",
          direction: "increase",
          estimatedHours: minutes ? round((minutes * days.length) / 60) : hoursIn(a, b),
          metricType: "tasks",
        });
        for (const d of days) {
          for (const w of dayWork.get(d)!) {
            if (tasks.length >= MAX_PLAN_TASKS) {
              truncated = true;
              break;
            }
            const item = w.unit && w.unit.itemIndex >= 0 ? allItems[w.unit.itemIndex]! : null;
            const name = item ? item.title : null;
            let title: string;
            if (input.dailyAction?.trim()) title = input.dailyAction.trim() + (name ? ` · ${name}` : "");
            else if (w.amount !== null) {
              const offset = item ? (item.progress ?? 0) + sumBefore(w.unit!, d) : null;
              const range = offset !== null && Number.isInteger(w.amount) && sizeUnit === "pages" ? ` (pp. ${offset + 1}–${offset + w.amount})` : "";
              title = `${verb} ${fmt(w.amount)} ${sizeUnit}${name ? ` of ${name}` : ""}${range}`;
            } else if (minutes) title = reading ? `Read for ${minutes} minutes${name ? `: ${name}` : ""}` : `${name ?? input.title}: ${minutes} minutes`;
            else title = `${reading ? "Reading session" : `Work on ${input.title}`}${name ? `: ${name}` : ""}`;
            tasks.push({
              key: `t${tasks.length}`,
              goalKey: key,
              title: title.slice(0, 200),
              date: d,
              estimatedMinutes: minutes,
              priority: item?.priority ?? "medium",
              amount: w.amount,
              itemKey: item ? item.key : null,
            });
          }
        }
      }
      a = addDays(b, 1);
    }
  }
  if (truncated) warnings.push(`Daily tasks are proposed for the first ${MAX_PLAN_TASKS} sessions only. Recalculate later to add more.`);
  goals.push(...weekGoals);

  function sumBefore(u: ScheduledUnit, date: string): number {
    let t = 0;
    for (const [d, v] of u.work) if (d < date && v !== null) t += v;
    return t;
  }

  // ---- items with their schedule
  const items: DraftItem[] = allItems.map((it) => {
    const u = units.find((x) => x.key === it.key);
    const days = u ? [...u.work.keys()].length : 0;
    const left = it.size !== null ? Math.max(0, it.size - (it.progress ?? 0)) : null;
    return {
      key: it.key,
      title: it.title,
      creator: it.creator,
      size: it.size,
      sizeAssumed: it.size === null && sized,
      sizeUnit,
      startDate: u?.start ?? it.startDate ?? from,
      dueDate: u?.due ?? it.endDate ?? to,
      priority: it.priority,
      days,
      perDay: left !== null && days ? round(left / days, 1) : perDayTarget,
      fixedDates: Boolean(it.startDate || it.endDate),
      placeholder: false,
      done: it.done,
      progress: it.progress,
    };
  });

  // ---- realism checks
  const perActiveDay = (() => {
    if (!hasSize) return null;
    const amounts = activeDays.map(amountOn).filter((v): v is number => v !== null);
    return amounts.length ? amounts.reduce((a, b) => a + b, 0) / amounts.length : null;
  })();
  if (minutes && minutes / 60 > Math.min(cap.availableHoursPerDay, cap.maxDailyHours)) {
    warnings.push(`${minutes} minutes a day is more than the ${Math.min(cap.availableHoursPerDay, cap.maxDailyHours)} hours a day you have available in Settings.`);
  }
  let speedNote: string | null = null;
  if (perActiveDay !== null && minutes) {
    const perHour = perActiveDay / (minutes / 60);
    speedNote = `About ${fmt(round(perActiveDay))} ${sizeUnit} in ${minutes} minutes means ${fmt(round(perHour))} ${sizeUnit} an hour (${fmt(round(minutes / Math.max(perActiveDay, 0.1), 1))} min per ${unitFor(sizeUnit, 1)}).`;
    if (reading && sizeUnit === "pages" && perHour > FAST_PAGES_PER_HOUR) {
      warnings.push(`${speedNote} That is faster than most people read. Add minutes, add reading days or choose a later completion date.`);
    }
  }
  if (reading && sizeUnit === "pages" && perActiveDay !== null && perActiveDay > 150) {
    warnings.push(`About ${Math.round(perActiveDay)} pages a day is a lot. Consider fewer books, more reading days or a later date.`);
  }

  // ---- one line per level
  const summary: DraftPlan["summary"] = [];
  const countsLine = (gs: DraftGoal[], per: string) => {
    if (!gs.length) return null;
    const ks = gs.map((g) => g.targetValue - g.startValue);
    const lo = Math.min(...ks);
    const hi = Math.max(...ks);
    if (!countMode) return `${fmt(round(ks.reduce((a, b) => a + b, 0) / ks.length, 2))} ${unitLabel} ${per} on average`;
    return lo === hi ? `${lo} ${unitFor(unitLabel, lo)} ${per}` : `${lo}–${hi} ${unitLabel} ${per}`;
  };
  const totalWork = activeDays.map(amountOn).filter((v): v is number => v !== null).reduce((a, b) => a + b, 0);
  const partlySized = hasSize && !perDayTarget && units.some((u) => [...u.work.values()].some((v) => v === null));
  const sizeNote = partlySized ? ` (on days with a ${unitFor(sizeUnit, 1)} count; other days are ${reading ? "reading " : ""}sessions)` : "";
  summary.push({
    level: "year",
    text: `${fmt(input.targetValue - input.startValue)} ${unitFor(unitLabel, span)}${hasSize && totalWork ? ` · about ${fmt(round(totalWork))} ${sizeUnit}${partlySized ? " for the items with a known size" : ""}` : ""}${minutes ? ` · about ${hours(minutes * totalActive)}` : ""}`,
  });
  const fullQuarters = quarterGoals.filter((q) => q.startDate >= from);
  if (halfGoals.length) summary.push({ level: "half", text: countsLine(halfGoals, "per half")! });
  if (quarterGoals.length) summary.push({ level: "quarter", text: countsLine(fullQuarters.length ? fullQuarters : quarterGoals, "per quarter")! });
  if (monthGoals.length) {
    let ml = countsLine(monthGoals, "per month")!;
    if (hasSize) {
      const totals = monthGoals
        .map((m) => activeBetween(m.startDate, m.targetDate).map(amountOn).filter((v): v is number => v !== null))
        .filter((a) => a.length)
        .map((a) => a.reduce((x, y) => x + y, 0));
      if (totals.length) ml += ` · about ${fmt(round(totals.reduce((a, b) => a + b, 0) / totals.length))} ${sizeUnit} a month${sizeNote}`;
    }
    if (minutes && scenario === "time") ml += ` · complete the scheduled sessions (about ${hours((minutes * totalActive) / Math.max(1, monthGoals.length))} a month)`;
    summary.push({ level: "month", text: ml });
  }
  const perWeekDays = weekdays.length;
  const weekText =
    perActiveDay !== null && minutes
      ? `about ${fmt(round(perActiveDay * perWeekDays))} ${sizeUnit} and ${hours(minutes * perWeekDays)}${sizeNote}`
      : perActiveDay !== null
        ? `about ${fmt(round(perActiveDay * perWeekDays))} ${sizeUnit}${sizeNote}`
        : minutes
          ? `${reading ? "read" : "work"} for ${hours(minutes * perWeekDays)} (${perWeekDays} × ${minutes} min)`
          : `optional: ${perWeekDays} ${reading ? "reading " : ""}session${perWeekDays === 1 ? "" : "s"} on your chosen days, or your own tasks`;
  summary.push({ level: "week", text: weekText });
  const dayText =
    perActiveDay !== null && minutes
      ? `${speedNote}${partlySized ? ` This is for days with a ${unitFor(sizeUnit, 1)} count; other days are ${reading ? "reading " : ""}sessions.` : ""}`
      : perActiveDay !== null
        ? `about ${fmt(round(perActiveDay))} ${sizeUnit} per ${reading ? "reading " : "active "}day${sizeNote}`
        : minutes
          ? `${reading ? "read" : "work"} for ${minutes} minutes`
          : `optional: a ${reading ? "reading " : ""}session or your own task`;
  summary.push({ level: "day", text: dayText });

  // ---- workload
  const weeksTotal = Math.max(1, (DateTime.fromISO(to, { zone: "UTC" }).diff(DateTime.fromISO(from, { zone: "UTC" }), "days").days + 1) / 7);
  const capacityHours = round(activeDays.length * Math.min(cap.availableHoursPerDay, cap.maxDailyHours));
  const plannedHoursPerWeek = minutes ? round((minutes * perWeekDays) / 60) : 0;
  const fits = !totalHours || totalHours <= capacityHours;
  const neededPerWeek = round(totalHours / weeksTotal);
  const message = !totalHours
    ? `No time estimate given, so the plan is based on ${hasSize ? sizeUnit : unitLabel}. Add minutes per day to see the time it takes.`
    : fits
      ? `${totalHours}h over ${round(weeksTotal)} weeks needs about ${neededPerWeek}h/week` +
        (plannedHoursPerWeek ? `; you plan ${plannedHoursPerWeek}h/week` : "") +
        ` and have about ${capacityHours}h of available time on your chosen days.` +
        (plannedHoursPerWeek && plannedHoursPerWeek < neededPerWeek ? ` Your weekly time is below the ${neededPerWeek}h/week needed: add minutes or days, or extend the date.` : "")
      : `This goal needs ${totalHours}h but only about ${capacityHours}h is available on your chosen days before ${to}. Reduce the scope, extend the date or add days.`;

  return {
    goals,
    milestones: input.milestones,
    tasks,
    items,
    scenario,
    summary,
    warnings,
    workload: { requiredHours: totalHours, plannedHoursPerWeek, weeks: round(weeksTotal), capacityHours, fits, message },
  };
}

/**
 * Spread `n` equal items over `days`, month by month in proportion to each month's available
 * days, so a year of 12 books gives one a month even though months differ in length. Returns
 * [first, last] day indexes per item; the last item ends on the last day.
 */
export function evenBlocks(days: string[], n: number): [number, number][] {
  if (!n || !days.length) return [];
  const byMonth: { idx: number[] }[] = [];
  let cur = "";
  days.forEach((d, i) => {
    if (d.slice(0, 7) !== cur) {
      cur = d.slice(0, 7);
      byMonth.push({ idx: [] });
    }
    byMonth[byMonth.length - 1]!.idx.push(i);
  });
  const out: [number, number][] = [];
  let seen = 0;
  let given = 0;
  let next = 0;
  for (const m of byMonth) {
    seen += m.idx.length;
    const target = Math.round((n * seen) / days.length);
    const c = target - given;
    for (let j = 1; j <= c; j++) {
      const end = m.idx[Math.max(0, Math.ceil((j * m.idx.length) / c) - 1)]!;
      out.push([Math.min(next, end), end]);
      next = end + 1;
    }
    given = target;
  }
  return out;
}
