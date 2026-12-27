import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { generateBreakdown, type BreakdownInput } from "@/lib/domain/breakdown";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { getPreferences } from "@/server/services/account";
import { applyPlan, createGoal, getGoalDetail, GoalError, loadGoalForest, recordProgress } from "@/server/services/goals";
import { addItem, deleteItem, listItems, recalculatePlan, setItemFinished, setItemProgress } from "@/server/services/plan";
import { draftToApplyPlan } from "@/server/services/suggestions";
import { setTaskStatus } from "@/server/services/tasks";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const TODAY = "2026-12-27";
const input = (extra: Partial<BreakdownInput> = {}): BreakdownInput => ({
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
  activeDays: [1, 2, 3, 4, 5, 6, 7],
  items: [
    { title: "Dune", creator: "Frank Herbert", size: 300, startDate: "2027-01-01", endDate: "2027-01-30" },
    { title: "Emma", creator: "Jane Austen" },
  ],
  sessionMinutes: 30,
  ...extra,
});

async function planned(extra: Partial<BreakdownInput> = {}) {
  const u = await makeUser();
  const prefs = await getPreferences(u.id);
  const draft = generateBreakdown(input(extra), prefs, TODAY);
  const settings = { sessionMinutes: 30, activeDays: [1, 2, 3, 4, 5, 6, 7], weeksForMonths: 1 };
  const res = await applyPlan(u.id, draftToApplyPlan(draft, "education", "Read more", settings), "UTC");
  const goals = await db().select().from(s.goals).where(eq(s.goals.userId, u.id));
  const byKey = (k: string) => goals.find((g) => g.planKey === k)!;
  return { u, prefs, draft, rootId: res.rootId, goals, byKey };
}

const goal = async (id: string) => (await db().select().from(s.goals).where(eq(s.goals.id, id)))[0]!;

describe("planned goals", () => {
  it("saves books as items, weekly goals that follow their tasks, and page-sized daily tasks", async () => {
    const { u, rootId, byKey, draft } = await planned();
    const root = await goal(rootId);
    expect(root).toMatchObject({ planKey: "root", metricType: "numeric", targetValue: 12 });
    expect(root.planSettings).toMatchObject({ sessionMinutes: 30 });
    expect(byKey("m2027-01")).toMatchObject({ metricType: "numeric", startValue: 0, targetValue: 1 });
    expect(byKey("w2027-01-04")).toMatchObject({ metricType: "tasks", unit: "pages", targetValue: 70 });

    const items = await listItems(u.id, rootId);
    expect(items.map((i) => [i.title, i.creator, i.size, i.datesFixed])).toEqual([
      ["Dune", "Frank Herbert", 300, true],
      ["Emma", "Jane Austen", null, false],
    ]);
    const tasks = await db().select().from(s.tasks).where(eq(s.tasks.userId, u.id));
    expect(tasks).toHaveLength(draft.tasks.length);
    const dune = tasks.filter((t) => t.milestoneId === items[0]!.id);
    expect(dune).toHaveLength(30);
    expect(dune.every((t) => t.planGenerated && t.planAmount === 10 && t.estimatedMinutes === 30)).toBe(true);

    // The goal page hides items from the ordinary milestones and shows them as books.
    const detail = await getGoalDetail(u.id, rootId, (await getPreferences(u.id))!);
    expect(detail!.milestones).toHaveLength(0);
    expect(detail!.items).toHaveLength(2);
    const monthDetail = await getGoalDetail(u.id, byKey("m2027-01").id, (await getPreferences(u.id))!);
    expect(monthDetail!.planRoot!.id).toBe(rootId);
  });

  it("never finishes a book because its pages or time are done; marking it finished updates every level", async () => {
    const { u, prefs, rootId, byKey } = await planned();
    const [dune] = await listItems(u.id, rootId);
    const duneTasks = await db().select().from(s.tasks).where(eq(s.tasks.milestoneId, dune!.id));
    for (const t of duneTasks) await setTaskStatus(u.id, prefs, t.id, "done");

    let [after] = await listItems(u.id, rootId);
    expect(after).toMatchObject({ done: 300, doneSource: "tasks", finished: false });
    expect((await goal(rootId)).currentValue).toBe(0);
    // The weekly goal follows its tasks.
    const forest = await loadGoalForest(u.id, "2027-01-10");
    expect(forest.goals.find((g) => g.planKey === "w2027-01-04")!.progress.pct).toBe(100);

    await setItemFinished(u.id, dune!.id, true);
    await setItemFinished(u.id, dune!.id, true); // twice is the same as once
    expect((await goal(rootId)).currentValue).toBe(1);
    expect((await goal(byKey("q2027-1").id)).currentValue).toBe(1);
    expect((await goal(byKey("m2027-01").id)).currentValue).toBe(1);
    [after] = await listItems(u.id, rootId);
    expect(after!.finished).toBe(true);

    await setItemFinished(u.id, dune!.id, false);
    expect((await goal(rootId)).currentValue).toBe(0);
    expect((await goal(byKey("m2027-01").id)).currentValue).toBe(0);
  });

  it("lets the person enter pages read, which then wins over finished tasks", async () => {
    const { u, rootId } = await planned();
    const [dune] = await listItems(u.id, rootId);
    await setItemProgress(u.id, dune!.id, 120);
    expect((await listItems(u.id, rootId))[0]).toMatchObject({ done: 120, doneSource: "manual" });
    await setItemProgress(u.id, dune!.id, null);
    expect((await listItems(u.id, rootId))[0]).toMatchObject({ done: 0, doneSource: "tasks" });
  });

  it("updates the yearly goal when progress is recorded on a planned month", async () => {
    const { u, rootId, byKey } = await planned();
    await recordProgress(u.id, byKey("m2027-03").id, 3, "");
    expect((await goal(rootId)).currentValue).toBe(3);
    expect((await goal(byKey("q2027-4").id)).currentValue).toBe(3);
    expect((await goal(byKey("m2027-01").id)).currentValue).toBe(3);
    const snaps = await db().select().from(s.progressSnapshots).where(eq(s.progressSnapshots.goalId, rootId));
    expect(snaps.some((x) => x.value === 3)).toBe(true);
  });

  it("does not push a hand-made child's value up to its parent", async () => {
    const u = await makeUser();
    const base = { description: "", category: "finances" as const, metricType: "numeric" as const, unit: "$", direction: "increase" as const, startValue: 0, currentValue: 0, priority: "medium" as const, status: "active" as const, estimatedHours: null, weight: 1 };
    const year = await createGoal(u.id, { ...base, title: "Save $12000", level: "year", parentId: null, startDate: "2027-01-01", targetDate: "2027-12-31", targetValue: 12000 });
    const march = await createGoal(u.id, { ...base, title: "Save $1000 in March", level: "month", parentId: year.id, startDate: "2027-03-01", targetDate: "2027-03-31", targetValue: 1000 });
    await recordProgress(u.id, march.id, 500, "");
    expect((await goal(year.id)).currentValue).toBe(0);
  });

  it("keeps the item count within the goal and takes a removed finished book off the count", async () => {
    const { u, rootId } = await planned({ targetValue: 3, items: [{ title: "A" }, { title: "B" }] });
    const c = await addItem(u.id, rootId, { title: "", creator: "", size: null, startDate: null, dueDate: null, priority: "medium" });
    expect(c.title).toBe("Book 3");
    await expect(addItem(u.id, rootId, { title: "D", creator: "", size: null, startDate: null, dueDate: null, priority: "medium" })).rejects.toBeInstanceOf(GoalError);
    await setItemFinished(u.id, c.id, true);
    expect((await goal(rootId)).currentValue).toBe(1);
    await deleteItem(u.id, c.id);
    expect((await goal(rootId)).currentValue).toBe(0);
  });

  it("recalculates the rest of the plan from today without losing done work", async () => {
    const { u, prefs, rootId, byKey } = await planned();
    const [dune] = await listItems(u.id, rootId);
    const tasks = await db().select().from(s.tasks).where(eq(s.tasks.userId, u.id));
    const doneTask = tasks.find((t) => t.milestoneId === dune!.id)!;
    await setTaskStatus(u.id, prefs, doneTask.id, "done");
    await setItemFinished(u.id, dune!.id, true);
    // January is closed off by hand; it must stay as it is.
    await db().update(s.goals).set({ status: "completed", title: "January (done)" }).where(eq(s.goals.id, byKey("m2027-01").id));

    const before = await db().select().from(s.goals).where(eq(s.goals.userId, u.id));
    const preview = await recalculatePlan(u.id, rootId, prefs, "2027-01-10", { sessionMinutes: 45 }, { dryRun: true });
    expect(preview.updated).toBeGreaterThan(0);
    expect(preview.plan.summary.find((l) => l.level === "day")!.text).toContain("45 minutes");
    // A preview changes nothing.
    expect(await db().select().from(s.goals).where(eq(s.goals.userId, u.id))).toEqual(before);
    expect((await goal(rootId)).planSettings).toMatchObject({ sessionMinutes: 30 });

    const res = await recalculatePlan(u.id, rootId, prefs, "2027-01-10", { sessionMinutes: 45 });
    expect(res.tasksCreated).toBeGreaterThan(0);
    expect((await goal(rootId)).planSettings).toMatchObject({ sessionMinutes: 45 });
    // Done work and the closed month are kept.
    expect((await db().select().from(s.tasks).where(eq(s.tasks.id, doneTask.id)))[0]!.status).toBe("done");
    expect((await goal(byKey("m2027-01").id)).title).toBe("January (done)");
    expect((await goal(rootId)).currentValue).toBe(1);
    // The 11 books left are spread from today: February starts at 1 and December ends at 12.
    expect((await goal(byKey("m2027-12").id)).targetValue).toBe(12);
    const open = await db()
      .select()
      .from(s.tasks)
      .where(and(eq(s.tasks.userId, u.id), eq(s.tasks.status, "todo")));
    // Open tasks from earlier days stay as they were; from today on, they use the new 45 minutes.
    const fromToday = open.filter((t) => t.dueAt! >= new Date("2027-01-10T00:00:00Z"));
    expect(fromToday.length).toBeGreaterThan(0);
    expect(fromToday.every((t) => t.estimatedMinutes === 45)).toBe(true);
    expect(fromToday.every((t) => t.milestoneId !== dune!.id)).toBe(true);
    expect(open.filter((t) => t.dueAt! < new Date("2027-01-10T00:00:00Z")).every((t) => t.estimatedMinutes === 30)).toBe(true);
  });

  it("keeps tasks the person edited and only recalculates planner goals", async () => {
    const { u, prefs, rootId } = await planned();
    const [t] = await db().select().from(s.tasks).where(eq(s.tasks.userId, u.id)).limit(1);
    await db().update(s.tasks).set({ planGenerated: false, title: "My own title" }).where(eq(s.tasks.id, t!.id));
    await recalculatePlan(u.id, rootId, prefs, "2026-12-27", {});
    expect((await db().select().from(s.tasks).where(eq(s.tasks.id, t!.id)))[0]!.title).toBe("My own title");

    const other = await makeUser();
    await expect(recalculatePlan(other.id, rootId, prefs, "2026-12-27", {})).rejects.toBeInstanceOf(GoalError);
    const base = { description: "", category: "personal" as const, metricType: "numeric" as const, unit: "books", direction: "increase" as const, startValue: 0, currentValue: 0, priority: "medium" as const, status: "active" as const, estimatedHours: null, weight: 1 };
    const manual = await createGoal(u.id, { ...base, title: "Old goal", level: "year", parentId: null, startDate: "2027-01-01", targetDate: "2027-12-31", targetValue: 5 });
    await expect(recalculatePlan(u.id, manual.id, prefs, "2026-12-27", {})).rejects.toThrow(/made with the planner/);
  });
});
