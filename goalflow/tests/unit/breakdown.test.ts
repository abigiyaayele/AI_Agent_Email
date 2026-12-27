import { describe, expect, it } from "vitest";
import { evenBlocks, generateBreakdown, splitWhole, unitFor, type BreakdownInput, type DraftPlan } from "@/lib/domain/breakdown";
import { isoWeekday } from "@/lib/domain/periods";
import { BreakdownSchema } from "@/lib/validation/goal";

const everyDay = { workingDays: [1, 2, 3, 4, 5, 6, 7], availableHoursPerDay: 3, maxDailyHours: 8 };
const weekdays = { workingDays: [1, 2, 3, 4, 5], availableHoursPerDay: 2, maxDailyHours: 8 };

const books = (extra: Partial<BreakdownInput> = {}): BreakdownInput => ({
  title: "Read 12 books in 2027",
  category: "education",
  unit: "books",
  direction: "increase",
  startValue: 0,
  targetValue: 12,
  startDate: "2027-01-01",
  targetDate: "2027-12-31",
  milestones: [],
  weeksForMonths: 1,
  ...extra,
});

const level = (p: DraftPlan, l: string) => p.goals.filter((g) => g.level === l);
const delta = (g: { startValue: number; targetValue: number }) => g.targetValue - g.startValue;
const line = (p: DraftPlan, l: string) => p.summary.find((x) => x.level === l)?.text ?? "";

/** Every child's increments add up to its parent's, and cumulative values connect. */
function expectConsistent(p: DraftPlan) {
  for (const parent of p.goals) {
    const kids = p.goals.filter((g) => g.parentKey === parent.key && g.metricType === "numeric");
    if (!kids.length) continue;
    expect(kids.reduce((a, k) => a + delta(k), 0)).toBeCloseTo(delta(parent), 5);
    expect(kids[0]!.startValue).toBe(parent.startValue);
    expect(kids[kids.length - 1]!.targetValue).toBe(parent.targetValue);
    for (let i = 1; i < kids.length; i++) expect(kids[i]!.startValue).toBe(kids[i - 1]!.targetValue);
    for (const k of kids) {
      expect(k.startDate >= parent.startDate && k.targetDate <= parent.targetDate).toBe(true);
    }
  }
}

describe("breakdown: only the yearly goal (scenario 4)", () => {
  const p = generateBreakdown(books(), everyDay, "2026-12-27");

  it("gives 3 books a quarter and 1 a month, adding up to 12", () => {
    expect(p.scenario).toBe("count");
    expect(level(p, "quarter").map(delta)).toEqual([3, 3, 3, 3]);
    expect(level(p, "month").map(delta)).toEqual(Array(12).fill(1));
    expect(level(p, "month").at(-1)!.targetValue).toBe(12);
    expectConsistent(p);
  });

  it("uses calendar quarters and months, with no six-month level unless asked", () => {
    expect(level(p, "half")).toHaveLength(0);
    expect(level(p, "quarter").map((q) => [q.startDate, q.targetDate])).toEqual([
      ["2027-01-01", "2027-03-31"],
      ["2027-04-01", "2027-06-30"],
      ["2027-07-01", "2027-09-30"],
      ["2027-10-01", "2027-12-31"],
    ]);
    const feb = level(p, "month").find((m) => m.startDate === "2027-02-01")!;
    expect(feb.targetDate).toBe("2027-02-28");
    expect(feb.title).toBe("February 2027: finish 1 book (2 of 12)");
  });

  it("makes weekly and daily work optional reading sessions, without asking for pages or minutes", () => {
    expect(line(p, "year")).toBe("12 books");
    expect(line(p, "quarter")).toBe("3 books per quarter");
    expect(line(p, "month")).toBe("1 book per month");
    expect(line(p, "week")).toMatch(/^optional: 7 reading sessions/);
    expect(line(p, "day")).toMatch(/^optional/);
    const weeks = level(p, "week");
    expect(weeks.every((w) => w.metricType === "tasks" && w.unit === "sessions")).toBe(true);
    expect(p.tasks).toHaveLength(31);
    expect(p.tasks.every((t) => t.estimatedMinutes === null && t.amount === null)).toBe(true);
    expect(p.workload.fits).toBe(true);
    expect(p.warnings).toEqual([]);
  });

  it("adds six-month goals when asked, still adding up", () => {
    const h = generateBreakdown(books({ includeHalves: true }), everyDay, "2026-12-27");
    expect(level(h, "half").map(delta)).toEqual([6, 6]);
    expect(level(h, "quarter").map((q) => q.parentKey)).toEqual(["h2027-1", "h2027-1", "h2027-2", "h2027-2"]);
    expectConsistent(h);
  });

  it("can skip weekly goals and daily tasks entirely", () => {
    const n = generateBreakdown(books({ weeksForMonths: 0 }), everyDay, "2026-12-27");
    expect(level(n, "week")).toHaveLength(0);
    expect(n.tasks).toHaveLength(0);
  });
});

describe("breakdown: total pages (scenario 1)", () => {
  // The example: a 300-page book to finish in 30 days.
  const p = generateBreakdown(books({ items: [{ title: "Dune", size: 300, startDate: "2027-01-01", endDate: "2027-01-30" }] }), everyDay, "2026-12-27");

  it("plans 10 pages a day, 70 a full week and 300 in the month", () => {
    expect(p.scenario).toBe("size");
    const dune = p.tasks.filter((t) => t.itemKey === "item0");
    expect(dune).toHaveLength(30);
    expect(dune.every((t) => t.amount === 10)).toBe(true);
    expect(dune.reduce((a, t) => a + t.amount!, 0)).toBe(300);
    const fullWeek = level(p, "week").find((w) => w.startDate === "2027-01-04")!;
    expect(fullWeek.targetValue).toBe(70);
    expect(fullWeek.unit).toBe("pages");
    expect(fullWeek.title).toBe("Week of 4 Jan: read 70 pages");
    expect(level(p, "month")[0]!.description).toContain("300 pages");
    expect(line(p, "month")).toContain("about 300 pages a month");
  });

  it("numbers the pages of each daily task", () => {
    expect(p.tasks[0]!.title).toBe("Read 10 pages of Dune (pp. 1–10)");
    expect(p.tasks[29]!.title).toBe("Read 10 pages of Dune (pp. 291–300)");
  });

  it("keeps the person's dates and finishes the book that month", () => {
    expect(p.items[0]).toMatchObject({ title: "Dune", startDate: "2027-01-01", dueDate: "2027-01-30", fixedDates: true, perDay: 10, days: 30 });
    expect(delta(level(p, "month")[0]!)).toBe(1);
    expectConsistent(p);
  });

  it("gives longer books more days when every size is known", () => {
    const q = generateBreakdown(
      books({ targetValue: 2, targetDate: "2027-03-31", items: [{ title: "Long", size: 600 }, { title: "Short", size: 300 }] }),
      everyDay,
      "2026-12-27",
    );
    const [long, short] = q.items;
    expect(long!.days).toBe(60);
    expect(short!.days).toBe(30);
    expect(long!.perDay).toBe(10);
    expect(short!.perDay).toBe(10);
    expect(short!.dueDate).toBe("2027-03-31");
  });

  it("reads at a chosen pages-per-day pace, one book after another", () => {
    const q = generateBreakdown(books({ targetValue: 2, items: [{ title: "A", size: 200 }, { title: "B", size: 100 }], sizePerDay: 20 }), everyDay, "2026-12-27");
    expect(q.items.map((i) => [i.startDate, i.dueDate])).toEqual([
      ["2027-01-01", "2027-01-10"],
      ["2027-01-11", "2027-01-15"],
    ]);
    expect(q.warnings).toEqual([]);
  });

  it("warns, and plans what is needed, when the chosen pace can't finish in time", () => {
    const q = generateBreakdown(
      books({ targetValue: 2, targetDate: "2027-01-10", items: [{ title: "A", size: 300 }, { title: "B", size: 300 }], sizePerDay: 20 }),
      everyDay,
      "2026-12-27",
    );
    expect(q.warnings.join(" ")).toMatch(/At 20 pages a day you would need 30 days but only 10 are available.*about 60 pages a day/);
    expect(q.items.at(-1)!.dueDate).toBe("2027-01-10");
  });

  it("spreads one book a month when only some sizes are known", () => {
    const q = generateBreakdown(books({ items: [{ title: "Dune", size: 412 }, { title: "Emma" }] }), everyDay, "2026-12-27");
    expect(level(q, "month").map(delta)).toEqual(Array(12).fill(1));
    expect(q.items[0]!.dueDate).toBe("2027-01-31");
    // Dune's pages over January; Emma has no page count, so February is time or sessions.
    expect(q.tasks.filter((t) => t.itemKey === "item0").reduce((a, t) => a + t.amount!, 0)).toBe(412);
    expect(line(q, "week")).toContain("other days are reading sessions");
  });
});

describe("breakdown: reading time only (scenario 2)", () => {
  const p = generateBreakdown(books({ sessionMinutes: 30 }), everyDay, "2026-12-27");

  it("makes time targets, not page targets", () => {
    expect(p.scenario).toBe("time");
    expect(line(p, "day")).toBe("read for 30 minutes");
    expect(line(p, "week")).toBe("read for 3.5 hours (7 × 30 min)");
    expect(line(p, "month")).toContain("complete the scheduled sessions");
    expect(line(p, "year")).toContain("12 books");
    const week = level(p, "week").find((w) => w.startDate === "2027-01-04")!;
    expect(week).toMatchObject({ unit: "minutes", targetValue: 210, metricType: "tasks" });
    expect(p.tasks.every((t) => t.estimatedMinutes === 30 && t.amount === null)).toBe(true);
    expect(p.tasks[0]!.title).toBe("Read for 30 minutes");
  });

  it("works out the hours, and checks them against the available time", () => {
    expect(p.workload.requiredHours).toBe(182.5);
    expect(p.workload.plannedHoursPerWeek).toBe(3.5);
    const tooLong = generateBreakdown(books({ sessionMinutes: 240 }), weekdays, "2026-12-27");
    expect(tooLong.warnings.join(" ")).toContain("240 minutes a day is more than the 2 hours a day");
  });
});

describe("breakdown: pages and time (scenario 3)", () => {
  it("shows both targets and the reading speed they need", () => {
    const p = generateBreakdown(books({ targetValue: 1, targetDate: "2027-01-30", items: [{ title: "Dune", size: 300 }], sessionMinutes: 30 }), everyDay, "2026-12-27");
    expect(p.scenario).toBe("size_time");
    expect(line(p, "day")).toBe("About 10 pages in 30 minutes means 20 pages an hour (3 min per page).");
    expect(line(p, "week")).toBe("about 70 pages and 3.5 hours");
    expect(p.tasks[0]).toMatchObject({ amount: 10, estimatedMinutes: 30 });
    expect(p.warnings).toEqual([]);
  });

  it("flags a pace faster than most people read", () => {
    const p = generateBreakdown(books({ targetValue: 1, targetDate: "2027-01-10", items: [{ title: "Big", size: 1000 }], sessionMinutes: 30 }), everyDay, "2026-12-27");
    expect(p.warnings.join(" ")).toContain("faster than most people read");
  });
});

describe("breakdown: calendar accuracy", () => {
  it("handles leap years (29 days in February 2028)", () => {
    const p = generateBreakdown(books({ startDate: "2028-01-01", targetDate: "2028-12-31", sessionMinutes: 30 }), everyDay, "2027-12-01");
    const feb = level(p, "month").find((m) => m.startDate === "2028-02-01")!;
    expect(feb.targetDate).toBe("2028-02-29");
    expect(feb.description).toContain("29 reading days");
    expect(p.workload.requiredHours).toBe(183); // 366 days × 30 min
    expectConsistent(p);
  });

  it("counts only the preferred days, and puts tasks only on them", () => {
    const p = generateBreakdown(books({ activeDays: [1, 3, 5], items: [{ title: "Dune", size: 390 }], targetValue: 1, targetDate: "2027-03-31" }), weekdays, "2026-12-27");
    expect(p.tasks.every((t) => [1, 3, 5].includes(isoWeekday(t.date)))).toBe(true);
    // January–March 2027 have 39 Mondays, Wednesdays and Fridays: 10 pages each.
    expect(p.items[0]!.days).toBe(39);
    expect(p.items[0]!.perDay).toBe(10);
    expect(line(p, "week")).toBe("about 30 pages");
  });

  it("aligns a custom start date to real quarters and months", () => {
    const p = generateBreakdown(books({ startDate: "2027-03-15", targetValue: 10 }), everyDay, "2027-03-01");
    const qs = level(p, "quarter");
    expect(qs[0]).toMatchObject({ startDate: "2027-03-15", targetDate: "2027-03-31" });
    expect(qs[0]!.title.startsWith("Q1 2027")).toBe(true);
    expect(qs[1]).toMatchObject({ startDate: "2027-04-01", targetDate: "2027-06-30" });
    expect(level(p, "month")[0]).toMatchObject({ startDate: "2027-03-15", targetDate: "2027-03-31" });
    expect(level(p, "month").at(-1)!.targetValue).toBe(10);
    expectConsistent(p);
  });

  it("finishes early when a preferred completion date is given", () => {
    const p = generateBreakdown(books({ finishBy: "2027-11-30" }), everyDay, "2026-12-27");
    expect(level(p, "month").find((m) => m.startDate === "2027-11-01")!.targetValue).toBe(12);
    expect(delta(level(p, "month").find((m) => m.startDate === "2027-12-01")!)).toBe(0);
    expect(level(p, "month").at(-1)!.title).toContain("keep going");
    const bad = generateBreakdown(books({ finishBy: "2028-02-01" }), everyDay, "2026-12-27");
    expect(bad.warnings.join(" ")).toContain("outside");
  });

  it("starts from today when the goal started earlier, and skips periods that already ended", () => {
    const p = generateBreakdown(books(), everyDay, "2027-04-10");
    expect(level(p, "month")[0]!.startDate).toBe("2027-04-01");
    expect(level(p, "quarter")).toHaveLength(3);
    expect(level(p, "month").at(-1)!.targetValue).toBe(12);
    expect(p.tasks[0]!.date).toBe("2027-04-10");
  });
});

describe("breakdown: progress so far and edge cases", () => {
  it("recalculates the remaining books from the current value", () => {
    // 2 of 12 read by 1 July: the 10 left are spread over the 6 months left.
    const p = generateBreakdown(books({ currentValue: 2 }), everyDay, "2027-07-01");
    const months = level(p, "month");
    expect(months).toHaveLength(6);
    expect(months[0]!.startValue).toBe(2);
    expect(months.reduce((a, m) => a + delta(m), 0)).toBe(10);
    expect(months.map(delta).every((d) => d === 1 || d === 2)).toBe(true);
    expect(months.at(-1)!.targetValue).toBe(12);
  });

  it("skips finished items and continues a half-read book where it stopped", () => {
    const p = generateBreakdown(
      books({
        targetValue: 2,
        currentValue: 1,
        targetDate: "2027-01-31",
        items: [
          { key: "a", title: "Done", size: 200, done: true },
          { key: "b", title: "Half", size: 300, progress: 150 },
        ],
      }),
      everyDay,
      "2027-01-17",
    );
    const half = p.tasks.filter((t) => t.itemKey === "b");
    expect(half.reduce((a, t) => a + t.amount!, 0)).toBe(150);
    expect(half[0]!.title).toMatch(/\(pp\. 151–/);
    expect(p.tasks.some((t) => t.itemKey === "a")).toBe(false);
  });

  it("names items without a title, and treats a zero size as unknown", () => {
    const p = generateBreakdown(books({ items: [{ title: "" }, { title: "  ", size: 0 }] }), everyDay, "2026-12-27");
    expect(p.items.map((i) => i.title)).toEqual(["Book 1", "Book 2"]);
    expect(p.items.every((i) => i.size === null)).toBe(true);
    expect(p.scenario).toBe("count");
  });

  it("warns about impossible schedules", () => {
    const p = generateBreakdown(books({ targetDate: "2027-01-08" }), everyDay, "2026-12-27");
    expect(p.warnings.join(" ")).toContain("more than one a day");
    expect(level(p, "month").at(-1)!.targetValue).toBe(12);
  });

  it("schedules nothing when the goal is already reached", () => {
    const p = generateBreakdown(books({ currentValue: 12 }), everyDay, "2027-06-01");
    expect(p.tasks).toHaveLength(0);
    expect(p.warnings.join(" ")).toContain("already reached");
  });

  it("spreads amounts like money evenly, and supports goals that go down", () => {
    const save = generateBreakdown(
      { ...books(), title: "Save $6000", category: "finances", unit: "$", targetValue: 6000 },
      everyDay,
      "2026-12-27",
    );
    expect(save.scenario).toBe("amount");
    expect(level(save, "month")[0]!.targetValue).toBe(510); // 6000 × 31/365 = 509.6
    expect(level(save, "month").at(-1)!.targetValue).toBe(6000);
    expectConsistent(save);
    const lose = generateBreakdown(
      { ...books(), title: "Lose 10 kg", category: "health", unit: "kg", direction: "decrease", startValue: 80, targetValue: 70 },
      everyDay,
      "2026-12-27",
    );
    expect(level(lose, "month").at(-1)!.targetValue).toBe(70);
    expect(level(lose, "month")[0]!.targetValue).toBeLessThan(80);
  });

  it("works for other goals with neutral wording (fitness, learning)", () => {
    const fit = generateBreakdown({ ...books(), title: "50 workouts", category: "fitness", unit: "workouts", targetValue: 50, sessionMinutes: 45, activeDays: [2, 4, 6] }, everyDay, "2026-12-27");
    expect(level(fit, "month").reduce((a, m) => a + delta(m), 0)).toBe(50);
    expect(fit.tasks[0]!.title).toBe("50 workouts: 45 minutes");
    expect(line(fit, "week")).toBe("work for 2.3 hours (3 × 45 min)");
    const learn = generateBreakdown(
      { ...books(), title: "Finish 4 courses", category: "education", unit: "courses", targetValue: 4, sizeUnit: "lessons", items: [{ title: "SQL", size: 20 }, { title: "Go", size: 30 }] },
      everyDay,
      "2026-12-27",
    );
    expect(level(learn, "quarter").map(delta)).toEqual([1, 1, 1, 1]);
    expect(learn.tasks.find((t) => t.itemKey === "item0")!.title).toMatch(/^Work on \d+ lessons of SQL$/);
  });
});

describe("breakdown helpers", () => {
  it("splits sizes into whole amounts that add up exactly", () => {
    expect(splitWhole(100, 3)).toEqual([33, 33, 34]);
    expect(splitWhole(10, 4).reduce((a, b) => a + b, 0)).toBe(10);
    expect(splitWhole(5, 0)).toEqual([]);
  });
  it("spreads equal items month by month", () => {
    const days = Array.from({ length: 59 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
    const b = evenBlocks(days, 2);
    expect(b.map(([, e]) => days[e])).toEqual(["2027-01-31", "2027-02-28"]);
  });
  it("uses singular units for one", () => {
    expect(unitFor("books", 1)).toBe("book");
    expect(unitFor("books", 2)).toBe("books");
    expect(unitFor("classes", 1)).toBe("class");
    expect(unitFor("stories", 1)).toBe("story");
    expect(unitFor("$", 1)).toBe("$");
  });
});

describe("breakdown validation", () => {
  const minimal = { title: "Read 12 books", category: "education", unit: "books", direction: "increase", targetValue: 12, startDate: "2027-01-01", targetDate: "2027-12-31" };

  it("needs only the goal: outcome, hours, minutes, pages and days are optional", () => {
    const r = BreakdownSchema.safeParse(minimal);
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({ outcome: "", startValue: 0, estimatedHours: null, sessionMinutes: null, sizePerDay: null, items: [], activeDays: [] });
  });

  it("treats empty or zero fields as not given", () => {
    const r = BreakdownSchema.parse({ ...minimal, sessionMinutes: "", sizePerDay: 0, estimatedHours: "", items: [{ title: "", size: "" }] });
    expect(r.sessionMinutes).toBeNull();
    expect(r.sizePerDay).toBeNull();
    expect(r.items[0]).toMatchObject({ title: "", size: null, startDate: null });
  });

  it("rejects more items than the target, bad dates and odd minutes", () => {
    expect(BreakdownSchema.safeParse({ ...minimal, targetValue: 1, items: [{}, {}] }).success).toBe(false);
    expect(BreakdownSchema.safeParse({ ...minimal, finishBy: "2028-01-05" }).success).toBe(false);
    expect(BreakdownSchema.safeParse({ ...minimal, items: [{ startDate: "2027-05-01", endDate: "2027-04-01" }] }).success).toBe(false);
    expect(BreakdownSchema.safeParse({ ...minimal, items: [{ endDate: "2028-04-01" }] }).success).toBe(false);
    expect(BreakdownSchema.safeParse({ ...minimal, sessionMinutes: 3 }).success).toBe(false);
    expect(BreakdownSchema.safeParse({ ...minimal, targetValue: 0 }).success).toBe(false);
  });
});
