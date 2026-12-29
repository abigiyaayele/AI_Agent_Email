import { DateTime } from "luxon";
import type { RepeatUnit } from "@/lib/constants";

/**
 * A flexible repeat for Lifestyle items (bills, chores, shopping runs): every `every` days, weeks,
 * months or years from `start`, optionally on chosen weekdays (weekly) or a day of the month
 * (monthly), until `end` or forever. Works on calendar dates only (`yyyy-MM-dd`), so time zones and
 * daylight saving never shift a due date.
 *
 * Examples: wash dishes { day, 1 }; laundry { week, 1, weekdays [6] }; bathroom { week, 2 };
 * curtains { month, 3 }; appliances { month, 6 }; bread { day, 2 }.
 */
export type Repeat = {
  unit: RepeatUnit;
  every: number;
  /** ISO weekdays (1 = Monday) for weekly repeats. Defaults to the start's weekday. */
  weekdays?: number[] | null;
  /** Day of the month for monthly repeats (1–31). Short months use their last day. */
  monthDay?: number | null;
  start: string;
  end?: string | null;
};

const MAX_STEPS = 5000;

function d(date: string) {
  return DateTime.fromISO(date, { zone: "UTC" });
}

/** Every due date on or after `from` and on or before `to` (inclusive), oldest first. */
export function repeatDates(rule: Repeat, from: string, to: string, limit = 400): string[] {
  const out: string[] = [];
  const start = d(rule.start);
  if (!start.isValid) return out;
  const every = Math.max(1, Math.floor(rule.every));
  const last = rule.end && rule.end < to ? rule.end : to;
  const push = (x: DateTime) => {
    const iso = x.toISODate()!;
    if (iso < rule.start || iso < from || iso > last) return;
    out.push(iso);
  };
  for (let i = 0; i < MAX_STEPS && out.length < limit; i++) {
    let probe: string;
    if (rule.unit === "day") {
      const x = start.plus({ days: i * every });
      probe = x.toISODate()!;
      push(x);
    } else if (rule.unit === "week") {
      const days = [...new Set(rule.weekdays?.length ? rule.weekdays : [start.weekday])].filter((n) => n >= 1 && n <= 7).sort((a, b) => a - b);
      const weekStart = start.minus({ days: start.weekday - 1 }).plus({ weeks: i * every });
      probe = weekStart.toISODate()!;
      for (const wd of days) push(weekStart.plus({ days: wd - 1 }));
    } else if (rule.unit === "month") {
      const m = start.startOf("month").plus({ months: i * every });
      const dom = Math.min(rule.monthDay ?? start.day, m.daysInMonth ?? 28);
      probe = m.toISODate()!;
      push(m.set({ day: dom }));
    } else {
      // plus({ years }) keeps 29 February on 28 February in common years.
      const x = start.plus({ years: i * every });
      probe = x.toISODate()!;
      push(x);
    }
    if (probe > last) break;
  }
  return out;
}

/** The first due date strictly after `after`, or null when the repeat has ended. */
export function nextDate(rule: Repeat, after: string): string | null {
  const from = d(after).plus({ days: 1 }).toISODate()!;
  // Look far enough ahead for the longest sensible interval.
  const horizon = d(from).plus(rule.unit === "year" ? { years: rule.every + 1 } : rule.unit === "month" ? { months: rule.every + 1 } : { days: (rule.unit === "week" ? 7 : 1) * rule.every + 8 }).toISODate()!;
  return repeatDates(rule, from, horizon, 1)[0] ?? null;
}

/** The first due date on or after `date`. */
export function firstDateFrom(rule: Repeat, date: string): string | null {
  return nextDate(rule, d(date).minus({ days: 1 }).toISODate()!);
}

const WD = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const UNIT: Record<RepeatUnit, [string, string]> = { day: ["day", "days"], week: ["week", "weeks"], month: ["month", "months"], year: ["year", "years"] };
const EVERY_ONE: Record<RepeatUnit, string> = { day: "Every day", week: "Every week", month: "Every month", year: "Every year" };

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** Plain-language description, e.g. "Every 2 weeks on Sat" or "Every 3 months on the 15th". */
export function describeRepeat(rule: Pick<Repeat, "unit" | "every" | "weekdays" | "monthDay">): string {
  const every = Math.max(1, rule.every);
  let base = every === 1 ? EVERY_ONE[rule.unit] : `Every ${every} ${UNIT[rule.unit][1]}`;
  if (rule.unit === "week" && rule.weekdays?.length) {
    const days = [...rule.weekdays].sort((a, b) => a - b);
    base += days.length === 7 ? " (every day)" : ` on ${days.map((n) => WD[n]).join(", ")}`;
  }
  if (rule.unit === "month" && rule.monthDay) base += ` on the ${ordinal(rule.monthDay)}`;
  return base;
}

/** Ready-made choices for the repeat picker. Anything else is a custom interval. */
export const REPEAT_PRESETS: { label: string; unit: RepeatUnit; every: number }[] = [
  { label: "Every day", unit: "day", every: 1 },
  { label: "Every 2 days", unit: "day", every: 2 },
  { label: "Every 3 days", unit: "day", every: 3 },
  { label: "Every week", unit: "week", every: 1 },
  { label: "Every 2 weeks", unit: "week", every: 2 },
  { label: "Every month", unit: "month", every: 1 },
  { label: "Every 2 months", unit: "month", every: 2 },
  { label: "Every 3 months", unit: "month", every: 3 },
  { label: "Every 4 months", unit: "month", every: 4 },
  { label: "Every 6 months", unit: "month", every: 6 },
  { label: "Every year", unit: "year", every: 1 },
];
