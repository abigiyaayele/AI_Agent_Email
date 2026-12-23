import { describe, expect, it } from "vitest";
import { activeStreak, describeActivity, isMilestoneMoment, timeAgo } from "@/lib/domain/activity";

describe("activity text", () => {
  it("describes each kind of event", () => {
    expect(describeActivity("task_completed", { title: "Walk" })).toBe("finished “Walk”");
    expect(describeActivity("task_completed", {})).toBe("finished a task");
    expect(describeActivity("task_added", { title: "Walk", assignees: ["a", "b"], joint: "all" })).toBe("added “Walk” for both of you to do together");
    expect(describeActivity("task_added", { title: "Walk", assignees: ["a"], joint: null })).toBe("added “Walk”");
    expect(describeActivity("progress_updated", { from: 100, to: 400, unit: "$" })).toBe("added $300 (now $400)");
    expect(describeActivity("progress_updated", { from: 10, to: 12, unit: "books" })).toBe("added 2 books (now 12 books)");
    expect(describeActivity("progress_updated", { from: 400, to: 350, unit: "$" })).toBe("corrected the total to $350");
    expect(describeActivity("milestone_reached", { title: "Halfway" })).toBe("reached the milestone “Halfway”");
    expect(describeActivity("participant_left", { removed: true })).toBe("is no longer part of the goal");
    expect(isMilestoneMoment("goal_completed")).toBe(true);
    expect(isMilestoneMoment("task_completed")).toBe(false);
  });

  it("counts a streak through today, or through yesterday before today's work", () => {
    expect(activeStreak(["2027-03-01", "2027-03-02", "2027-03-03"], "2027-03-03")).toBe(3);
    expect(activeStreak(["2027-03-01", "2027-03-02"], "2027-03-03")).toBe(2);
    expect(activeStreak(["2027-03-01"], "2027-03-03")).toBe(0);
    expect(activeStreak([], "2027-03-03")).toBe(0);
  });

  it("says how long ago in the person's zone", () => {
    const now = new Date("2027-03-03T12:00:00Z");
    expect(timeAgo(new Date("2027-03-03T11:59:40Z"), now, "UTC")).toBe("just now");
    expect(timeAgo(new Date("2027-03-03T11:15:00Z"), now, "UTC")).toBe("45 min ago");
    expect(timeAgo(new Date("2027-03-03T08:00:00Z"), now, "UTC")).toBe("4 h ago");
    expect(timeAgo(new Date("2027-03-02T20:30:00Z"), now, "UTC")).toBe("yesterday, 20:30");
    expect(timeAgo(new Date("2027-01-10T09:00:00Z"), now, "UTC")).toBe("10 Jan, 09:00");
    expect(timeAgo(new Date("2026-11-10T09:00:00Z"), now, "UTC")).toBe("10 Nov 2026");
  });
});
