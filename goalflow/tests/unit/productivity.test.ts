import { describe, expect, it } from "vitest";
import { dailyProgress, lastMonths, lastWeeks, productivityTrend, rollingAverage, rollUp, type ProgressTask } from "@/lib/domain/productivity";

const t = (anchor: string | null, status: ProgressTask["status"], completed: string | null = status === "done" ? anchor : null): ProgressTask => ({ anchor, status, completed });

describe("daily progress", () => {
  it("compares planned and done per day and counts every completion on its day", () => {
    const tasks = [
      t("2026-12-14", "done"),
      t("2026-12-14", "todo"),
      t("2026-12-14", "deferred"),
      t("2026-12-14", "done", "2026-12-15"), // planned Monday, finished Tuesday
      t(null, "done", "2026-12-15"), // unplanned work
    ];
    const [mon, tue] = dailyProgress(tasks, "2026-12-14", "2026-12-15");
    expect(mon).toEqual({ date: "2026-12-14", planned: 3, done: 2, pending: 1, pct: 66.7, completed: 1 });
    expect(tue).toEqual({ date: "2026-12-15", planned: 0, done: 0, pending: 0, pct: null, completed: 2 });
  });

  it("rolls days up into periods", () => {
    const days = dailyProgress([t("2026-12-14", "done"), t("2026-12-20", "todo"), t("2026-12-21", "done")], "2026-12-14", "2026-12-27");
    const [w1, w2] = rollUp(days, lastWeeks("2026-12-27", 2));
    expect(w1).toMatchObject({ start: "2026-12-14", end: "2026-12-20", planned: 2, done: 1, pct: 50, completed: 1 });
    expect(w2).toMatchObject({ start: "2026-12-21", planned: 1, done: 1, pct: 100 });
  });

  it("lists weeks and months ending with the current one", () => {
    expect(lastWeeks("2026-12-16", 2, 1)).toEqual([
      { start: "2026-12-07", end: "2026-12-13" },
      { start: "2026-12-14", end: "2026-12-20" },
    ]);
    expect(lastWeeks("2026-12-16", 1, 7)[0]!.start).toBe("2026-12-13");
    expect(lastMonths("2026-03-31", 3)).toEqual([
      { start: "2026-01-01", end: "2026-01-31" },
      { start: "2026-02-01", end: "2026-02-28" },
      { start: "2026-03-01", end: "2026-03-31" },
    ]);
  });
});

describe("productivity trend", () => {
  const series = (counts: number[], end = "2026-12-16") => {
    const days = dailyProgress([], "2026-01-01", end).slice(-counts.length);
    return days.map((d, i) => ({ ...d, completed: counts[i]! }));
  };

  it("compares the recent window with the one before it", () => {
    const tr = productivityTrend(series([1, 1, 1, 1, 2, 2, 2, 2]), 4);
    expect(tr).toMatchObject({ recentAvg: 2, previousAvg: 1, changePct: 100, direction: "up" });
    expect(productivityTrend(series([2, 2, 1, 1]), 2).direction).toBe("down");
    expect(productivityTrend(series([0, 0, 0, 0]), 2)).toMatchObject({ changePct: null, direction: "flat", bestWeekday: null });
  });

  it("finds the best weekday and the active-day streak (today may still be open)", () => {
    // Ends Wed 16 Dec; Mon 14 has the most.
    const tr = productivityTrend(series([0, 1, 1, 5, 2, 0]), 3);
    expect(tr.bestWeekday).toBe(1);
    expect(tr.activeStreak).toBe(4);
  });

  it("smooths with a trailing average", () => {
    expect(rollingAverage([3, 0, 3, 6], 2)).toEqual([3, 1.5, 1.5, 4.5]);
  });
});
