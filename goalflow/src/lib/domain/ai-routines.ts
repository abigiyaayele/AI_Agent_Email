import { instantToLocal, isoWeekday } from "./periods";

/**
 * AI routines: work the assistant does on a timer instead of in a chat. The person turns each one
 * on once in Settings; every run still only saves suggestions that wait for their Accept.
 */
export type AiRoutineId = "morning_plan" | "weekly_checkin";

export type RoutinePrefs = {
  timezone: string;
  aiEnabled: boolean;
  aiMorningPlan: boolean;
  aiWeeklyCheckin: boolean;
  /** HH:mm. The morning plan runs from this time. */
  dailyPlanTime: string;
  /** HH:mm. The weekly check-in runs from this time on the review day. */
  dailyReviewTime: string;
  /** ISO weekday (7 = Sunday) of the weekly check-in. */
  weeklyReviewDay: number;
};

/**
 * How long after its time a routine may still start, for example after the server was asleep.
 * Later than this it waits for the next day, so turning the morning plan on in the evening does
 * not plan a day that is nearly over.
 */
export const MORNING_WINDOW_MINUTES = 4 * 60;

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h! * 60 + m!;
};

/** The routines that should run now for one person, with the local date each run is for. */
export function dueRoutines(p: RoutinePrefs, now: Date): { routine: AiRoutineId; localDate: string }[] {
  if (!p.aiEnabled) return [];
  const local = instantToLocal(now, p.timezone);
  const at = minutes(local.time);
  const out: { routine: AiRoutineId; localDate: string }[] = [];
  if (p.aiMorningPlan) {
    const from = minutes(p.dailyPlanTime);
    if (at >= from && at < from + MORNING_WINDOW_MINUTES) out.push({ routine: "morning_plan", localDate: local.date });
  }
  // The check-in may start any time from the review time until the day ends.
  if (p.aiWeeklyCheckin && isoWeekday(local.date) === p.weeklyReviewDay && at >= minutes(p.dailyReviewTime)) {
    out.push({ routine: "weekly_checkin", localDate: local.date });
  }
  return out;
}

export const ROUTINE_LABEL: Record<AiRoutineId, string> = {
  morning_plan: "Morning plan",
  weekly_checkin: "Weekly check-in",
};
