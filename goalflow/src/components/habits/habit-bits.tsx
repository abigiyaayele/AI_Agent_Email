import { addDays, formatDate } from "@/lib/domain/periods";
import { consistency, isScheduledOn, weekStart, type HabitRule } from "@/lib/domain/habits";
import { cn } from "@/components/ui";
import type { HabitColor } from "@/lib/constants";
import type { Habit } from "@/server/db/schema";
import type { HabitFormValues, HabitLogInfo } from "./habit-client";

/** The fields the logging controls need. */
export const logInfo = (h: Habit): HabitLogInfo => ({ habitId: h.id, title: h.title, kind: h.kind, measure: h.measure, target: h.target, unit: h.unit, color: h.color });

/** The edit form's starting values. */
export const formValues = (h: Habit): HabitFormValues => ({
  title: h.title,
  emoji: h.emoji,
  color: h.color,
  routine: h.routine,
  description: h.description,
  kind: h.kind,
  measure: h.measure,
  target: h.target,
  unit: h.unit,
  reminderTime: h.reminderTime,
  frequency: h.frequency,
  daysOfWeek: h.daysOfWeek,
  timesPerWeek: h.timesPerWeek,
  startDate: h.startDate,
  goalId: h.goalId,
});

/** Overall consistency per week across several habits, oldest week first. */
export function weeklyConsistency(habits: { rule: HabitRule; done: Set<string> }[], today: string, weeks: number, weekStartsOn = 1) {
  const current = weekStart(today, weekStartsOn);
  return Array.from({ length: weeks }, (_, i) => {
    const ws = addDays(current, -7 * (weeks - 1 - i));
    let done = 0;
    let expected = 0;
    for (const h of habits) {
      const c = consistency(h.rule, h.done, ws, addDays(ws, 6), today, weekStartsOn);
      done += c.done;
      expected += c.expected;
    }
    return { label: formatDate(ws, "d LLL"), start: ws, done, expected, pct: expected ? Math.round((done / expected) * 100) : null };
  });
}

/**
 * A year-at-a-glance grid (one column per week, one row per weekday), GitHub-style. Read-only;
 * the month calendar is where days are edited.
 */
export function YearHeatmap({ rule, done, today, weekStartsOn = 1, quit = false }: { rule: HabitRule; done: Set<string>; today: string; weekStartsOn?: number; quit?: boolean }) {
  const yes = quit ? "clean" : "done";
  const no = quit ? "slip" : "not done";
  const lastWeek = weekStart(today, weekStartsOn);
  const columns = Array.from({ length: 53 }, (_, i) => addDays(lastWeek, -7 * (52 - i)));
  const count = columns.reduce((n, ws) => n + Array.from({ length: 7 }, (_, d) => addDays(ws, d)).filter((d) => done.has(d)).length, 0);
  return (
    <div>
      <div className="overflow-x-auto pb-1">
        <div className="flex gap-[3px]" role="img" aria-label={`${count} ${quit ? "clean days" : "check-ins"} in the last 12 months`}>
          {columns.map((ws) => (
            <div key={ws} className="flex flex-col gap-[3px]">
              {Array.from({ length: 7 }, (_, d) => {
                const date = addDays(ws, d);
                const future = date > today;
                const before = date < rule.startDate;
                return (
                  <span
                    key={date}
                    title={future ? undefined : `${formatDate(date, "EEE d LLL yyyy")}: ${done.has(date) ? yes : no}`}
                    className={cn(
                      "h-2.5 w-2.5 rounded-[2px]",
                      future ? "bg-transparent" : done.has(date) ? "goal-fill" : before ? "bg-surface-2/50" : quit && isScheduledOn(rule, date) ? "bg-danger-soft" : "bg-surface-2",
                    )}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 flex items-center gap-2 text-xs text-muted">
        <span className={cn("inline-block h-2.5 w-2.5 rounded-[2px]", quit ? "bg-danger-soft" : "bg-surface-2")} /> {no}
        <span className="inline-block h-2.5 w-2.5 rounded-[2px] goal-fill" /> {yes} · {count} {quit ? "clean days" : "check-ins"} in the last 12 months
      </p>
    </div>
  );
}

/** The habit's emoji on a soft tile of its colour. */
export function HabitBadge({ emoji, color, size = "md" }: { emoji: string; color: HabitColor; size?: "sm" | "md" | "lg" }) {
  return (
    <span
      className={cn(
        "goal-tint inline-flex shrink-0 items-center justify-center rounded-xl",
        `pop-${color}`,
        size === "sm" ? "size-7 text-base" : size === "lg" ? "size-12 text-2xl" : "size-10 text-xl",
      )}
      aria-hidden
    >
      {emoji}
    </span>
  );
}
