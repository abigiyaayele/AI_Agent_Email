import { describe, expect, it } from "vitest";
import { digestDue, digestText, frequencyFor, quietUntil } from "@/lib/domain/collab-notify";
import { applyTemplate, findTemplate, GOAL_TEMPLATES } from "@/lib/domain/goal-templates";
import { forecast, milestoneTimeline, monthBounds, monthsBetween, objectivesByMonth } from "@/lib/domain/milestones";
import { describeActivity } from "@/lib/domain/activity";
import { TogetherGoalSchema } from "@/lib/validation/shared-goal";

describe("quiet hours", () => {
  const at = (iso: string) => new Date(iso);
  it("holds pushes during a window that crosses midnight, until it ends", () => {
    // 23:30 in Berlin (UTC+1 in winter) is inside 23:00-07:00; it ends at 07:00 the next morning.
    expect(quietUntil(at("2027-01-10T22:30:00Z"), "Europe/Berlin", "23:00", "07:00")?.toISOString()).toBe("2027-01-11T06:00:00.000Z");
    // 03:00 local, same window, ends at 07:00 that morning.
    expect(quietUntil(at("2027-01-11T02:00:00Z"), "Europe/Berlin", "23:00", "07:00")?.toISOString()).toBe("2027-01-11T06:00:00.000Z");
    expect(quietUntil(at("2027-01-11T12:00:00Z"), "Europe/Berlin", "23:00", "07:00")).toBeNull();
  });
  it("handles a daytime window and an empty one", () => {
    expect(quietUntil(at("2027-01-11T13:30:00Z"), "UTC", "13:00", "14:00")?.toISOString()).toBe("2027-01-11T14:00:00.000Z");
    expect(quietUntil(at("2027-01-11T14:00:00Z"), "UTC", "13:00", "14:00")).toBeNull();
    expect(quietUntil(at("2027-01-11T13:30:00Z"), "UTC", "09:00", "09:00")).toBeNull();
  });
});

describe("daily summary", () => {
  it("is due once the evening review time has passed, in the person's time zone", () => {
    expect(digestDue(new Date("2027-01-11T19:59:00Z"), "UTC", "20:00")).toBe(false);
    expect(digestDue(new Date("2027-01-11T20:00:00Z"), "UTC", "20:00")).toBe(true);
    expect(digestDue(new Date("2027-01-11T19:30:00Z"), "Europe/Berlin", "20:00")).toBe(true);
  });
  it("lists the first few items and counts the rest", () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ title: `Item ${i + 1}`, body: i === 0 ? "In “Trip”." : "" }));
    const t = digestText(items);
    expect(t.title).toBe("6 updates from your shared goals");
    expect(t.body.split("\n")).toEqual(["Item 1: In “Trip”.", "Item 2", "Item 3", "Item 4", "…and 2 more."]);
    expect(digestText([{ title: "One", body: "" }]).title).toBe("1 update from your shared goals");
  });
  it("uses saved choices and falls back to the defaults", () => {
    expect(frequencyFor([], "milestone")).toBe("instant");
    expect(frequencyFor([], "comments")).toBe("digest");
    expect(frequencyFor([{ eventKind: "comments", frequency: "off" }], "comments")).toBe("off");
  });
});

describe("milestones and objectives", () => {
  it("works out month bounds and the months a goal spans", () => {
    expect(monthBounds("2027-02")).toEqual({ start: "2027-02-01", end: "2027-02-28" });
    expect(monthBounds("2028-02-15")).toEqual({ start: "2028-02-01", end: "2028-02-29" });
    expect(monthsBetween("2027-11-20", "2028-02-01")).toEqual(["2027-11", "2027-12", "2028-01", "2028-02"]);
  });
  it("orders the timeline and marks what's done, overdue, next and later", () => {
    const m = (id: string, dueDate: string | null, done = false) => ({ id, dueDate, completedAt: done ? new Date() : null, sortOrder: 0 });
    const t = milestoneTimeline([m("later", "2027-06-01"), m("none", null), m("done", "2027-01-01", true), m("late", "2027-02-01"), m("next", "2027-04-01")], "2027-03-01");
    expect(t.map((x) => [x.id, x.state])).toEqual([
      ["done", "done"],
      ["late", "overdue"],
      ["next", "current"],
      ["later", "upcoming"],
      ["none", "upcoming"],
    ]);
  });
  it("groups objectives by month", () => {
    const g = objectivesByMonth([{ periodStart: "2027-03-01" }, { periodStart: "2027-01-01" }, { periodStart: "2027-03-01" }, { periodStart: null }]);
    expect(g.map((x) => [x.month, x.items.length])).toEqual([
      ["2027-01", 1],
      ["2027-03", 2],
    ]);
  });
  it("describes a reached objective", () => {
    expect(describeActivity("milestone_reached", { title: "Save $500", objective: true })).toBe("hit the monthly objective “Save $500”");
  });
});

describe("forecast", () => {
  const p = (day: string, pct: number) => ({ at: new Date(`${day}T12:00:00Z`), pct });
  it("projects the finish date from the recent pace", () => {
    const f = forecast([p("2027-01-01", 0), p("2027-01-29", 40)], "2027-06-30", "2027-01-29");
    expect(f.perWeek).toBe(10);
    expect(f.verdict).toBe("on_track");
    expect(f.projectedDate).toBe("2027-03-12");
  });
  it("says when it's behind, stalled, too early or done", () => {
    expect(forecast([p("2027-01-01", 0), p("2027-01-29", 4)], "2027-03-01", "2027-01-29").verdict).toBe("behind");
    expect(forecast([p("2027-01-01", 20), p("2027-01-29", 20)], "2027-03-01", "2027-01-29").verdict).toBe("stalled");
    expect(forecast([p("2027-01-01", 20)], "2027-03-01", "2027-01-29").verdict).toBe("too_early");
    expect(forecast([p("2027-01-01", 20), p("2027-01-02", 100)], "2027-03-01", "2027-01-29").verdict).toBe("done");
  });
  it("uses only the last four weeks, so a slow start doesn't drag the projection", () => {
    const f = forecast([p("2027-01-01", 0), p("2027-03-01", 2), p("2027-03-29", 30)], "2027-12-31", "2027-03-29");
    expect(f.perWeek).toBe(7);
  });
});

describe("goal templates", () => {
  it("has nine distinct templates", () => {
    expect(GOAL_TEMPLATES).toHaveLength(9);
    expect(new Set(GOAL_TEMPLATES.map((t) => t.id)).size).toBe(9);
    expect(findTemplate("nope")).toBeUndefined();
  });
  it.each(GOAL_TEMPLATES.map((t) => [t.id, t] as const))("%s fills in a goal that passes validation", (_id, t) => {
    const v = applyTemplate(t, "2027-01-15");
    expect(v.milestones.every((m) => m.dueDate >= v.startDate && m.dueDate <= v.targetDate)).toBe(true);
    const parsed = TogetherGoalSchema.safeParse({ ...v, direction: v.lessIsBetter ? "decrease" : "increase", visibility: "everyone", invites: [] });
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });
});
