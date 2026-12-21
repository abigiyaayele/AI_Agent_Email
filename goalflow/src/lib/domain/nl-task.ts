import { addDays } from "./periods";
import type { Priority } from "@/lib/constants";

/**
 * Rule-based parser for plain-language task entry, e.g.
 * "Tomorrow I need to study NestJS for two hours, read 20 pages, and go to the gym at 6 PM".
 * Pure and deterministic: used when no AI is configured, and to check AI output.
 */
export type ParsedTask = {
  title: string;
  /** Local date (YYYY-MM-DD) or null when none was given. */
  date: string | null;
  /** Local wall-clock time (HH:mm) or null. */
  time: string | null;
  estimatedMinutes: number | null;
  priority: Priority;
};

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  "forty-five": 45,
  fifty: 50,
  sixty: 60,
  ninety: 90,
};

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const WEEKDAY_SHORT = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_SHORT = MONTHS.map((m) => m.slice(0, 3));

const FILLERS = [
  /^(and\s+then|and|then|also|plus)\s+/i,
  /^(i\s+)?(really\s+)?(need|have|want|got|ought)\s+to\s+/i,
  /^i\s+(should|must|will|'ll|shall)\s+/i,
  /^i'll\s+/i,
  /^(please\s+)?(remind\s+me\s+to|remember\s+to|don't\s+forget\s+to)\s+/i,
  /^(gotta|let's|lets)\s+/i,
  /^please\s+/i,
  /^to\s+/i,
];

const num = (raw: string): number | null => {
  const w = raw.toLowerCase();
  if (w in NUMBER_WORDS) return NUMBER_WORDS[w]!;
  const n = Number(w);
  return Number.isFinite(n) ? n : null;
};

const pad = (n: number) => String(n).padStart(2, "0");

function isoWeekday(date: string): number {
  // 1 = Monday ... 7 = Sunday, computed in UTC from the calendar date.
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

type Extract<T> = { value: T; rest: string } | null;

function extractDate(text: string, today: string): Extract<string> {
  const rules: [RegExp, (m: RegExpMatchArray) => string | null][] = [
    [/\b(\d{4})-(\d{2})-(\d{2})\b/, (m) => `${m[1]}-${m[2]}-${m[3]}`],
    [/\b(the\s+)?day\s+after\s+tomorrow\b/i, () => addDays(today, 2)],
    [/\b(tomorrow|tmrw|tmr)\b/i, () => addDays(today, 1)],
    [/\b(today|tonight|this\s+(morning|afternoon|evening))\b/i, () => today],
    [/\bin\s+(\w+)\s+days?\b/i, (m) => (num(m[1]!) ? addDays(today, num(m[1]!)!) : null)],
    [/\bnext\s+week\b/i, () => addDays(today, 8 - isoWeekday(today))],
    [
      new RegExp(`\\b(on\\s+|this\\s+|next\\s+)?(${WEEKDAYS.join("|")}|${WEEKDAY_SHORT.join("|")})\\b`, "i"),
      (m) => {
        const word = m[2]!.toLowerCase();
        const target = (WEEKDAYS.includes(word) ? WEEKDAYS.indexOf(word) : WEEKDAY_SHORT.indexOf(word)) + 1;
        let delta = (target - isoWeekday(today) + 7) % 7;
        if (delta === 0) delta = 7;
        if (m[1]?.trim().toLowerCase() === "next" && delta < 7) delta += 0; // "next friday" = the coming Friday
        return addDays(today, delta);
      },
    ],
    [
      new RegExp(`\\b(on\\s+)?(${MONTHS.join("|")}|${MONTH_SHORT.join("|")})\\.?\\s+(\\d{1,2})(st|nd|rd|th)?\\b`, "i"),
      (m) => monthDay(m[2]!, Number(m[3]), today),
    ],
    [
      new RegExp(`\\b(on\\s+)?(the\\s+)?(\\d{1,2})(st|nd|rd|th)?\\s+(of\\s+)?(${MONTHS.join("|")}|${MONTH_SHORT.join("|")})\\b`, "i"),
      (m) => monthDay(m[6]!, Number(m[3]), today),
    ],
  ];
  for (const [re, fn] of rules) {
    const m = text.match(re);
    if (!m) continue;
    const value = fn(m);
    if (value) return { value, rest: text.replace(m[0], " ") };
  }
  return null;
}

function monthDay(monthWord: string, day: number, today: string): string | null {
  const w = monthWord.toLowerCase().slice(0, 3);
  const month = MONTH_SHORT.indexOf(w) + 1;
  if (month < 1 || day < 1 || day > 31) return null;
  let year = Number(today.slice(0, 4));
  let candidate = `${year}-${pad(month)}-${pad(day)}`;
  if (candidate < today) candidate = `${++year}-${pad(month)}-${pad(day)}`;
  // Reject impossible dates such as 31 February.
  const check = new Date(`${candidate}T00:00:00Z`);
  return check.getUTCMonth() + 1 === month ? candidate : null;
}

function to24(hour: number, minute: number, meridiem: string | undefined): string | null {
  let h = hour;
  const mer = meridiem?.toLowerCase().replace(/\./g, "");
  if (mer === "pm" && h < 12) h += 12;
  if (mer === "am" && h === 12) h = 0;
  if (!mer && h >= 1 && h <= 6) h += 12; // "gym at 6" means the evening
  if (h > 23 || minute > 59) return null;
  return `${pad(h)}:${pad(minute)}`;
}

function extractTime(text: string): Extract<string> {
  const rules: [RegExp, (m: RegExpMatchArray) => string | null][] = [
    [/\b(at\s+)?noon\b/i, () => "12:00"],
    [/\b(at\s+)?midnight\b/i, () => "00:00"],
    [/\b(at\s+)?(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)?(?=\W|$)/i, (m) => to24(Number(m[2]), Number(m[3]), m[4])],
    [/\b(at\s+)?(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?=\W|$)/i, (m) => to24(Number(m[2]), 0, m[3])],
    [/\bat\s+(\d{1,2})\b(?!\s*(%|pages?|km|kg|mins?|minutes?|hours?|hrs?|times?|reps?))/i, (m) => to24(Number(m[1]), 0, undefined)],
  ];
  for (const [re, fn] of rules) {
    const m = text.match(re);
    if (!m) continue;
    const value = fn(m);
    if (value) return { value, rest: text.replace(m[0], " ") };
  }
  return null;
}

function extractDuration(text: string): Extract<number> {
  const unit = (u: string) => (/^h/i.test(u) ? 60 : 1);
  const rules: [RegExp, (m: RegExpMatchArray) => number | null][] = [
    [/\bfor\s+half\s+an?\s+hour\b/i, () => 30],
    [/\bfor\s+an?\s+hour\s+and\s+a\s+half\b/i, () => 90],
    [
      /\b(for\s+)?(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|forty-five|fifty|sixty|ninety)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i,
      (m) => {
        // Bare "20m" or "2h" is fine; bare words like "two hours" need context to avoid eating titles such as "a m..."
        const n = num(m[2]!);
        if (n === null) return null;
        if (!m[1] && /^(a|an)$/i.test(m[2]!)) return null;
        return Math.round(n * unit(m[3]!));
      },
    ],
  ];
  for (const [re, fn] of rules) {
    const m = text.match(re);
    if (!m) continue;
    const value = fn(m);
    if (value && value >= 5 && value <= 720) return { value, rest: text.replace(m[0], " ") };
  }
  return null;
}

function extractPriority(text: string): Extract<Priority> {
  const rules: [RegExp, Priority][] = [
    [/\b(urgent(ly)?|asap|critical)\b|!!+/i, "critical"],
    [/\b(high\s+priority|important)\b|!(?=\s|$)/i, "high"],
    [/\b(low\s+priority|someday|when\s+i\s+can)\b/i, "low"],
  ];
  for (const [re, value] of rules) {
    const m = text.match(re);
    if (m) return { value, rest: text.replace(m[0], " ") };
  }
  return null;
}

function cleanTitle(raw: string): string {
  let t = raw.replace(/\s+/g, " ").trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const re of FILLERS) {
      const next = t.replace(re, "");
      if (next !== t) {
        t = next.trim();
        changed = true;
      }
    }
  }
  t = t
    .replace(/\b(on|at|by|in|for)\s*$/i, "")
    .replace(/^[\s,.;:!-]+|[\s,.;:!-]+$/g, "")
    .trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : "";
}

/** Split a sentence into one chunk per task. */
export function splitTasks(text: string): string[] {
  return text
    .split(/\n|;|,|\s+and\s+then\s+|\.\s+(?=[A-Z])/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * Parses plain text into one or more tasks. A date given once ("Tomorrow I need to …, …")
 * applies to every task in the sentence that names no date of its own.
 */
export function parseTaskText(text: string, today: string): ParsedTask[] {
  const parts = splitTasks(text.slice(0, 2000));
  const parsed = parts.map((part) => {
    let rest = ` ${part} `;
    const date = extractDate(rest, today);
    if (date) rest = date.rest;
    const time = extractTime(rest);
    if (time) rest = time.rest;
    const duration = extractDuration(rest);
    if (duration) rest = duration.rest;
    const priority = extractPriority(rest);
    if (priority) rest = priority.rest;
    return {
      title: cleanTitle(rest),
      date: date?.value ?? null,
      time: time?.value ?? null,
      estimatedMinutes: duration?.value ?? null,
      priority: priority?.value ?? ("medium" as Priority),
    };
  });
  const sharedDate = parsed.find((p) => p.date)?.date ?? null;
  return parsed
    .filter((p) => p.title.length > 0)
    .map((p) => ({ ...p, title: p.title.slice(0, 300), date: p.date ?? (p.time ? (sharedDate ?? today) : sharedDate) }));
}
