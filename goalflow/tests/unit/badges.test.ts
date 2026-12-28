import { describe, expect, it } from "vitest";
import { habitBadges, milestoneAt, streakBadges, TOTAL_BADGES } from "@/lib/domain/badges";

describe("habit badges", () => {
  it("earns streak badges from the longest streak and keeps them after a break", () => {
    const p = habitBadges({ longest: 30, current: 2, unit: "day" }, 40);
    const names = p.earned.map((b) => b.id);
    expect(names).toContain("streak-day-7");
    expect(names).toContain("streak-day-30");
    expect(names).not.toContain("streak-day-60");
    expect(names).toContain("total-10");
    expect(names).not.toContain("total-50");
  });

  it("points next at the closest badge, following the live streak", () => {
    const p = habitBadges({ longest: 10, current: 12, unit: "day" }, 12);
    expect(p.next?.badge.id).toBe("streak-day-14");
    expect(p.next?.have).toBe(12);
    expect(p.next?.pct).toBeCloseTo(12 / 14);
  });

  it("uses week thresholds for weekly habits", () => {
    expect(streakBadges("week")[0]!.threshold).toBe(2);
    const p = habitBadges({ longest: 4, current: 4, unit: "week" }, 12);
    expect(p.earned.map((b) => b.id)).toEqual(["streak-week-2", "streak-week-4", "total-10"]);
  });

  it("splits every badge into earned or locked", () => {
    const p = habitBadges({ longest: 0, current: 0, unit: "day" }, 0);
    expect(p.earned).toHaveLength(0);
    expect(p.locked).toHaveLength(streakBadges("day").length + TOTAL_BADGES.length);
  });

  it("names the milestone a streak lands on", () => {
    expect(milestoneAt(7, "day")?.name).toBe("One week strong");
    expect(milestoneAt(8, "day")).toBeNull();
    expect(milestoneAt(52, "week")?.emoji).toBe("🏆");
  });
});
