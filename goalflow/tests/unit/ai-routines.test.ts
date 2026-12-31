import { describe, expect, it } from "vitest";
import { dueRoutines, type RoutinePrefs } from "@/lib/domain/ai-routines";
import { localToInstant } from "@/lib/domain/periods";

const base: RoutinePrefs = { timezone: "Africa/Addis_Ababa", aiEnabled: true, aiMorningPlan: true, aiWeeklyCheckin: true, dailyPlanTime: "08:00", dailyReviewTime: "20:00", weeklyReviewDay: 7 };
const at = (date: string, time: string, tz = base.timezone) => localToInstant(date, time, tz);

describe("dueRoutines", () => {
  // 2027-01-03 is a Sunday.
  it("runs the morning plan from its time, in the person's time zone, for a few hours", () => {
    expect(dueRoutines(base, at("2027-01-04", "07:59"))).toEqual([]);
    expect(dueRoutines(base, at("2027-01-04", "08:00"))).toEqual([{ routine: "morning_plan", localDate: "2027-01-04" }]);
    expect(dueRoutines(base, at("2027-01-04", "11:59"))).toHaveLength(1);
    expect(dueRoutines(base, at("2027-01-04", "12:00"))).toEqual([]);
  });

  it("runs the weekly check-in on the review day from the review time until midnight", () => {
    expect(dueRoutines(base, at("2027-01-03", "19:59"))).toEqual([]);
    expect(dueRoutines(base, at("2027-01-03", "20:00"))).toEqual([{ routine: "weekly_checkin", localDate: "2027-01-03" }]);
    expect(dueRoutines(base, at("2027-01-03", "23:59"))).toHaveLength(1);
    expect(dueRoutines(base, at("2027-01-04", "20:30"))).toEqual([]);
  });

  it("does nothing when the AI or the routine is off", () => {
    expect(dueRoutines({ ...base, aiEnabled: false }, at("2027-01-03", "20:30"))).toEqual([]);
    expect(dueRoutines({ ...base, aiMorningPlan: false }, at("2027-01-04", "09:00"))).toEqual([]);
    expect(dueRoutines({ ...base, aiWeeklyCheckin: false }, at("2027-01-03", "20:30"))).toEqual([]);
  });
});
