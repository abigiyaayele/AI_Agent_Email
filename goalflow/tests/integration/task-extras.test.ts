import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { TaskSchema, TemplateSchema, BulkTaskSchema } from "@/lib/validation/task";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { getPreferences } from "@/server/services/account";
import { createGoal } from "@/server/services/goals";
import type { GoalInput } from "@/lib/validation/goal";
import { listTags } from "@/server/services/notes";
import {
  addChecklistItem,
  addDependency,
  bulkDeleteTasks,
  bulkUpdateTasks,
  createTask,
  duplicateTask,
  getTask,
  listTaskTags,
  listTasks,
  setTaskStatus,
  TaskError,
  updateTask,
} from "@/server/services/tasks";
import { createTaskFromTemplate, createTemplate, listTemplates, templateFromTask } from "@/server/services/task-templates";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const input = (over: Record<string, unknown>) => TaskSchema.parse({ title: "Task", ...over });
const bulk = (over: Record<string, unknown>) => BulkTaskSchema.parse(over);

async function setup() {
  const u = await makeUser();
  const prefs = (await getPreferences(u.id))!;
  return { u, prefs };
}

describe("task tags", () => {
  it("saves, edits and filters by tags without leaking into the notes tag list", async () => {
    const { u, prefs } = await setup();
    const a = await createTask(u.id, prefs, input({ title: "A", tags: "Work, #errands, work" }));
    await createTask(u.id, prefs, input({ title: "B", tags: "home" }));
    expect((await getTask(u.id, a.id))!.tags).toEqual(["errands", "work"]);

    const work = await listTasks(u.id, "UTC", { tag: "work" });
    expect(work.map((r) => r.task.title)).toEqual(["A"]);
    expect(work[0]!.tags).toEqual(["errands", "work"]);

    await updateTask(u.id, prefs, a.id, input({ title: "A", tags: "errands" }));
    expect((await getTask(u.id, a.id))!.tags).toEqual(["errands"]);
    const history = (await getTask(u.id, a.id))!.history.find((h) => h.action === "task.updated");
    expect(history?.data).toMatchObject({ tags: { from: ["errands", "work"], to: ["errands"] } });

    expect((await listTaskTags(u.id)).map((t) => t.name).sort()).toEqual(["errands", "home"]);
    expect(await listTags(u.id)).toEqual([]);
  });

  it("keeps each person's tags separate", async () => {
    const a = await setup();
    const b = await setup();
    await createTask(a.u.id, a.prefs, input({ tags: "secret" }));
    expect(await listTaskTags(b.u.id)).toEqual([]);
    expect(await listTasks(b.u.id, "UTC", { tag: "secret" })).toEqual([]);
  });
});

describe("bulk edit", () => {
  it("changes status, priority, goal and tags for many tasks at once", async () => {
    const { u, prefs } = await setup();
    const goal = await createGoal(u.id, {
      title: "Ship", description: "", level: "year", parentId: null, category: "career", startDate: "2026-01-01", targetDate: "2026-12-31",
      metricType: "numeric", unit: "", direction: "increase", startValue: 0, targetValue: 1, currentValue: 0, priority: "high", status: "active", estimatedHours: 10, weight: 1,
    } as GoalInput);
    const a = await createTask(u.id, prefs, input({ title: "A", tags: "old, keep" }));
    const b = await createTask(u.id, prefs, input({ title: "B" }));
    const r = await bulkUpdateTasks(u.id, prefs, bulk({ ids: [a.id, b.id], status: "in_progress", priority: "high", addTags: ["new"], removeTags: ["old"], goalId: goal.id }));
    expect(r).toEqual({ updated: 2, skipped: [] });
    const rows = await listTasks(u.id, "UTC", {});
    for (const row of rows) {
      expect(row.task.status).toBe("in_progress");
      expect(row.task.priority).toBe("high");
      expect(row.task.goalId).toBe(goal.id);
    }
    expect(rows.find((x) => x.task.id === a.id)!.tags).toEqual(["keep", "new"]);
    expect(rows.find((x) => x.task.id === b.id)!.tags).toEqual(["new"]);
  });

  it("skips tasks still blocked by an unselected open task, and reports them", async () => {
    const { u, prefs } = await setup();
    const blocker = await createTask(u.id, prefs, input({ title: "Blocker" }));
    const a = await createTask(u.id, prefs, input({ title: "A" }));
    const b = await createTask(u.id, prefs, input({ title: "B" }));
    await addDependency(u.id, a.id, blocker.id);
    const r = await bulkUpdateTasks(u.id, prefs, bulk({ ids: [a.id, b.id], status: "done" }));
    expect(r.updated).toBe(1);
    expect(r.skipped).toEqual([{ title: "A", reason: "blocked by “Blocker”" }]);

    // Selecting the blocker too marks all of them done.
    await setTaskStatus(u.id, prefs, b.id, "todo");
    const r2 = await bulkUpdateTasks(u.id, prefs, bulk({ ids: [a.id, blocker.id], status: "done" }));
    expect(r2).toEqual({ updated: 2, skipped: [] });
  });

  it("never touches another person's tasks", async () => {
    const a = await setup();
    const b = await setup();
    const t = await createTask(a.u.id, a.prefs, input({ title: "Mine" }));
    expect(await bulkUpdateTasks(b.u.id, b.prefs, bulk({ ids: [t.id], priority: "low" }))).toEqual({ updated: 0, skipped: [] });
    expect(await bulkDeleteTasks(b.u.id, [t.id])).toBe(0);
    expect((await getTask(a.u.id, t.id))!.task.priority).toBe("medium");
  });

  it("deletes many tasks at once", async () => {
    const { u, prefs } = await setup();
    const a = await createTask(u.id, prefs, input({ title: "A" }));
    const b = await createTask(u.id, prefs, input({ title: "B", scheduledStart: "2026-11-02T07:00", durationMinutes: "30", recurrenceFreq: "daily" }));
    expect(await bulkDeleteTasks(u.id, [a.id, b.id])).toBe(2);
    expect(await listTasks(u.id, "UTC", {})).toEqual([]);
    expect(await db().select().from(s.recurringRules).where(eq(s.recurringRules.userId, u.id))).toEqual([]);
  });

  it("asks for at least one change", () => {
    expect(BulkTaskSchema.safeParse({ ids: ["5b0d3a52-8f43-4a8f-9e7a-1f4f0a3f9b11"] }).success).toBe(false);
  });
});

describe("duplicate", () => {
  it("copies the task with tags and an unticked checklist, but not its start time", async () => {
    const { u, prefs } = await setup();
    const t = await createTask(u.id, prefs, input({ title: "Weekly report", tags: "work", scheduledStart: "2026-11-02T09:00", durationMinutes: "30", dueAt: "2026-11-03T17:00", estimatedMinutes: "45" }));
    await addChecklistItem(u.id, t.id, "Collect numbers");
    const copy = await duplicateTask(u.id, prefs, t.id);
    const d = (await getTask(u.id, copy.id))!;
    expect(d.task).toMatchObject({ title: "Weekly report (copy)", status: "todo", scheduledStart: null, estimatedMinutes: 45 });
    expect(d.task.dueAt?.toISOString()).toBe(t.dueAt?.toISOString());
    expect(d.tags).toEqual(["work"]);
    expect(d.checklist.map((c) => [c.title, c.done])).toEqual([["Collect numbers", false]]);
  });

  it("refuses another person's task", async () => {
    const a = await setup();
    const b = await setup();
    const t = await createTask(a.u.id, a.prefs, input({}));
    await expect(duplicateTask(b.u.id, b.prefs, t.id)).rejects.toBeInstanceOf(TaskError);
  });
});

describe("templates", () => {
  it("saves a task as a template and creates new tasks from it", async () => {
    const { u, prefs } = await setup();
    const t = await createTask(u.id, prefs, input({ title: "Groceries", tags: "errands", priority: "low", estimatedMinutes: "40" }));
    await addChecklistItem(u.id, t.id, "Milk");
    await addChecklistItem(u.id, t.id, "Bread");
    const tpl = await templateFromTask(u.id, t.id, "Shopping");
    expect(tpl).toMatchObject({ name: "Shopping", title: "Groceries", priority: "low", estimatedMinutes: 40, tags: ["errands"], checklist: ["Milk", "Bread"] });
    await expect(templateFromTask(u.id, t.id, "Shopping")).rejects.toThrow(/already have a template/);

    const n = await createTaskFromTemplate(u.id, tpl.id);
    const d = (await getTask(u.id, n.id))!;
    expect(d.task).toMatchObject({ title: "Groceries", priority: "low", estimatedMinutes: 40, scheduledStart: null });
    expect(d.tags).toEqual(["errands"]);
    expect(d.checklist.map((c) => c.title)).toEqual(["Milk", "Bread"]);
  });

  it("creates a template from the form, one checklist item per line", async () => {
    const { u } = await setup();
    await createTemplate(u.id, TemplateSchema.parse({ name: "Workout", title: "Gym", tags: "health", checklist: "Warm up\n\n  Lift \nStretch" }));
    const [row] = await listTemplates(u.id);
    expect(row!.template).toMatchObject({ name: "Workout", checklist: ["Warm up", "Lift", "Stretch"], tags: ["health"] });
  });

  it("keeps templates private", async () => {
    const a = await setup();
    const b = await setup();
    const tpl = await createTemplate(a.u.id, TemplateSchema.parse({ name: "Mine", title: "Mine" }));
    expect(await listTemplates(b.u.id)).toEqual([]);
    await expect(createTaskFromTemplate(b.u.id, tpl.id)).rejects.toBeInstanceOf(TaskError);
  });
});
