import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNotNull } from "drizzle-orm";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { SharedTaskSchema, TogetherGoalSchema, type TogetherGoalInput } from "@/lib/validation/shared-goal";
import { getPreferences } from "@/server/services/account";
import { acceptInvite, changeRole, createTogetherGoal, getSharedGoalDetail, removeParticipant, SharedGoalError, updateSharedGoal } from "@/server/services/shared-goals";
import { createSharedTask, deleteSharedTask, getSharedBoard, reassignSharedTask, setSharedTaskDone, updateSharedTask } from "@/server/services/shared-tasks";
import { bulkUpdateTasks, setTaskStatus } from "@/server/services/tasks";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

// A Monday well in the future, so "upcoming" and "overdue" checks are stable.
const DAY = "2027-03-01";
const NOW = new Date("2027-03-01T08:00:00Z");

const draft = (over: Partial<Record<keyof TogetherGoalInput, unknown>> = {}): TogetherGoalInput =>
  TogetherGoalSchema.parse({
    title: "Healthy spring",
    category: "health",
    kind: "shared",
    startDate: "2027-01-01",
    targetDate: "2027-12-31",
    metricType: "tasks",
    ...over,
  });

async function goalWith(others: number, over: Partial<Record<keyof TogetherGoalInput, unknown>> = {}) {
  const owner = await makeUser();
  const people = [];
  for (let i = 0; i < others; i++) people.push(await makeUser());
  const res = await createTogetherGoal(owner.id, draft({ invites: people.map((p) => p.email), ...over }));
  for (const [i, p] of people.entries()) await acceptInvite(p.id, { inviteId: res.sent[i]!.inviteId });
  return { owner, people, goal: res.goal };
}

const task = (over: Record<string, unknown>) => SharedTaskSchema.parse({ title: "Go for a run", date: DAY, ...over });
const prefsOf = (userId: string) => getPreferences(userId);
const board = (userId: string, goalId: string, view: "day" | "week" = "day", date = DAY) => getSharedBoard(userId, goalId, { view, date, tz: "UTC", weekStartsOn: 1 }, NOW);

async function expectError(p: Promise<unknown>, code: SharedGoalError["code"], message?: RegExp) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(SharedGoalError);
  expect((err as SharedGoalError).code).toBe(code);
  if (message) expect((err as Error).message).toMatch(message);
}

describe("assigning tasks", () => {
  it("lets the owner give a task to a member, who owns it and is told", async () => {
    const { owner, people, goal } = await goalWith(1);
    const [t] = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ assignees: [people[0]!.id], time: "07:30", durationMinutes: 45 }));
    expect(t).toMatchObject({ userId: people[0]!.id, assignedBy: owner.id, goalId: goal.id, estimatedMinutes: 45, jointId: null });
    expect(t!.scheduledStart!.toISOString()).toBe("2027-03-01T07:30:00.000Z");
    const notes = await db().select().from(s.notifications).where(eq(s.notifications.userId, people[0]!.id));
    expect(notes.map((n) => n.title)).toContain("User 1 added a task for you");
    expect(notes.find((n) => n.title.includes("task"))!.url).toBe(`/together/${goal.id}?tab=tasks`);
  });

  it("lets members add tasks for themselves only, unless the goal is a couple goal", async () => {
    const { owner, people, goal } = await goalWith(2);
    const member = people[0]!;
    const mine = await createSharedTask(member.id, await prefsOf(member.id), goal.id, task({ assignees: [member.id] }));
    expect(mine[0]).toMatchObject({ userId: member.id, assignedBy: null });
    await expectError(createSharedTask(member.id, await prefsOf(member.id), goal.id, task({ assignees: [owner.id] })), "forbidden", /owner and admins/);
    // Admins can assign.
    await changeRole(owner.id, goal.id, member.id, "admin");
    const given = await createSharedTask(member.id, await prefsOf(member.id), goal.id, task({ assignees: [people[1]!.id] }));
    expect(given[0]!.userId).toBe(people[1]!.id);

    const couple = await goalWith(1, { kind: "couple" });
    const partner = couple.people[0]!;
    const forOwner = await createSharedTask(partner.id, await prefsOf(partner.id), couple.goal.id, task({ assignees: [couple.owner.id] }));
    expect(forOwner[0]).toMatchObject({ userId: couple.owner.id, assignedBy: partner.id });
  });

  it("refuses people outside the goal, and hides the goal from strangers", async () => {
    const { owner, goal } = await goalWith(1);
    const stranger = await makeUser();
    await expectError(createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ assignees: [stranger.id] })), "invalid", /isn't part of this goal/);
    await expectError(createSharedTask(stranger.id, await prefsOf(stranger.id), goal.id, task({ assignees: [stranger.id] })), "not_found");
    const [t] = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ assignees: [owner.id] }));
    await expectError(setSharedTaskDone(stranger.id, await prefsOf(stranger.id), t!.id, true), "not_found", /Task not found/);
    await expectError(deleteSharedTask(stranger.id, t!.id), "not_found");
    await expectError(board(stranger.id, goal.id), "not_found");
  });

  it("validates the form: a time needs a day, and repeats need both", () => {
    expect(SharedTaskSchema.safeParse({ title: "x", assignees: ["8d0f7a39-1f0e-4f43-9c64-111111111111"], time: "09:00" }).success).toBe(false);
    expect(SharedTaskSchema.safeParse({ title: "x", assignees: ["8d0f7a39-1f0e-4f43-9c64-111111111111"], date: DAY, repeat: "daily" }).success).toBe(false);
    expect(SharedTaskSchema.safeParse({ title: "x", assignees: [] }).success).toBe(false);
    expect(SharedTaskSchema.safeParse({ title: "x", assignees: ["8d0f7a39-1f0e-4f43-9c64-111111111111"] }).success).toBe(true);
  });

  it("puts a day-only task due at the end of that day in the creator's zone", async () => {
    const { owner, goal } = await goalWith(0);
    await db().update(s.userPreferences).set({ timezone: "America/New_York" }).where(eq(s.userPreferences.userId, owner.id));
    const [t] = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ assignees: [owner.id] }));
    expect(t!.scheduledStart).toBeNull();
    expect(t!.dueAt!.toISOString()).toBe("2027-03-02T04:59:00.000Z");
  });
});

describe("joint tasks", () => {
  it("'each of us' is done only when everyone has ticked their part", async () => {
    const { owner, people, goal } = await goalWith(1, { kind: "couple" });
    const partner = people[0]!;
    const rows = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ title: "20 minute walk", assignees: [owner.id, partner.id], jointMode: "all" }));
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.jointId)).size).toBe(1);
    expect(rows.every((r) => r.jointMode === "all")).toBe(true);

    await setSharedTaskDone(owner.id, await prefsOf(owner.id), rows.find((r) => r.userId === owner.id)!.id, true);
    let b = await board(partner.id, goal.id);
    expect(b.items).toHaveLength(1);
    expect(b.items[0]!.joint).toMatchObject({ mode: "all", done: 1, total: 2 });
    expect(b.items[0]!.complete).toBe(false);
    expect(b.items[0]!.myTaskId).toBe(rows.find((r) => r.userId === partner.id)!.id);
    expect(b.team).toEqual({ done: 1, total: 2, pct: 50 });

    await setSharedTaskDone(partner.id, await prefsOf(partner.id), b.items[0]!.myTaskId!, true);
    b = await board(partner.id, goal.id);
    expect(b.items[0]!.complete).toBe(true);
    expect(b.people.map((p) => [p.done, p.total])).toEqual([
      [1, 1],
      [1, 1],
    ]);
  });

  it("'one of us' finishes everyone's copy, credits only the doer, and reopens together", async () => {
    const { owner, people, goal } = await goalWith(1, { kind: "couple" });
    const partner = people[0]!;
    const rows = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ title: "Book the restaurant", assignees: [owner.id, partner.id], jointMode: "any" }));
    const partnerCopy = rows.find((r) => r.userId === partner.id)!;
    await setSharedTaskDone(partner.id, await prefsOf(partner.id), partnerCopy.id, true);
    const [ownerCopy] = await db().select().from(s.tasks).where(eq(s.tasks.id, rows.find((r) => r.userId === owner.id)!.id));
    expect(ownerCopy).toMatchObject({ status: "done", completedBy: partner.id });

    const b = await board(owner.id, goal.id);
    expect(b.items[0]).toMatchObject({ complete: true, myDone: true });
    expect(b.team).toEqual({ done: 1, total: 1, pct: 100 });
    const byId = Object.fromEntries(b.people.map((p) => [p.userId, p]));
    expect(byId[partner.id]).toMatchObject({ done: 1, total: 1 });
    expect(byId[owner.id]).toMatchObject({ done: 0, total: 0 });
    // The goal's Team card credits the person who did it.
    const d = await getSharedGoalDetail(owner.id, goal.id, DAY);
    expect(Object.fromEntries(d.people.map((p) => [p.userId, p.done]))).toEqual({ [owner.id]: 0, [partner.id]: 1 });

    // Reopening from the planner (the ordinary task service) reopens both copies.
    await setTaskStatus(owner.id, await prefsOf(owner.id), ownerCopy!.id, "todo");
    const after = await db().select().from(s.tasks).where(eq(s.tasks.jointId, rows[0]!.jointId!));
    expect(after.map((r) => r.status)).toEqual(["todo", "todo"]);
    expect(after.every((r) => r.completedBy === null)).toBe(true);

    // Bulk "done" in the task list syncs too.
    await bulkUpdateTasks(owner.id, await prefsOf(owner.id), { ids: [ownerCopy!.id], status: "done" });
    const [p2] = await db().select().from(s.tasks).where(eq(s.tasks.id, partnerCopy.id));
    expect(p2).toMatchObject({ status: "done", completedBy: owner.id });
  });

  it("only the person doing a task can tick it off", async () => {
    const { owner, people, goal } = await goalWith(1);
    const [t] = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ assignees: [people[0]!.id] }));
    await expectError(setSharedTaskDone(owner.id, await prefsOf(owner.id), t!.id, true), "forbidden", /Only User \d+ can tick this off/);
  });
});

describe("repeating tasks", () => {
  it("creates each day's copy for the person doing it, and joint copies line up", async () => {
    const { owner, people, goal } = await goalWith(1, { kind: "couple" });
    const partner = people[0]!;
    await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ title: "Stretch", time: "07:00", repeat: "weekdays", assignees: [owner.id, partner.id] }));
    const b = await board(partner.id, goal.id, "week");
    expect(b.days[0]).toBe(DAY);
    const stretch = b.items.filter((i) => i.title === "Stretch");
    expect(stretch.map((i) => i.day)).toEqual(["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05"]);
    expect(stretch.every((i) => i.joint?.total === 2 && i.recurring && i.time === "07:00")).toBe(true);
    expect(b.perDay.map((d) => d.total)).toEqual([2, 2, 2, 2, 2, 0, 0]);
    const instances = await db().select().from(s.tasks).where(isNotNull(s.tasks.recurrenceParentId));
    expect(instances.every((t) => t.jointMode === "all" && t.jointId !== null)).toBe(true);
    expect(instances.filter((t) => t.userId === partner.id)).toHaveLength(4);
    expect(instances.filter((t) => t.userId === partner.id).every((t) => t.assignedBy === owner.id)).toBe(true);
  });

  it("starts a weekly repeat on the first chosen weekday", async () => {
    const { owner, goal } = await goalWith(0);
    const [t] = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ time: "18:00", repeat: "weekly", repeatDays: [3, 5], assignees: [owner.id] }));
    expect(t!.scheduledStart!.toISOString()).toBe("2027-03-03T18:00:00.000Z");
    const b = await board(owner.id, goal.id, "week");
    expect(b.items.map((i) => i.day)).toEqual(["2027-03-03", "2027-03-05"]);
  });

  it("stops repeating from a chosen day and keeps earlier and finished ones", async () => {
    const { owner, goal } = await goalWith(0);
    const [tpl] = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ title: "Journal", time: "21:00", repeat: "daily", assignees: [owner.id] }));
    let b = await board(owner.id, goal.id, "week");
    expect(b.items).toHaveLength(7);
    const wed = b.items.find((i) => i.day === "2027-03-03")!;
    await setSharedTaskDone(owner.id, await prefsOf(owner.id), b.items.find((i) => i.day === "2027-03-04")!.taskId, true);
    await deleteSharedTask(owner.id, wed.taskId, "series");
    b = await board(owner.id, goal.id, "week");
    expect(b.items.map((i) => i.day).sort()).toEqual(["2027-03-01", "2027-03-02", "2027-03-04"]);
    const [rule] = await db().select().from(s.recurringRules).where(eq(s.recurringRules.userId, owner.id));
    expect(rule).toBeUndefined();
    expect((await db().select().from(s.tasks).where(eq(s.tasks.id, tpl!.id)))[0]!.recurringRuleId).toBeNull();
    // Nothing comes back next week.
    expect((await board(owner.id, goal.id, "week", "2027-03-08")).items).toHaveLength(0);
  });
});

describe("changing tasks", () => {
  it("moves a task (and its upcoming repeats) to someone else", async () => {
    const { owner, people, goal } = await goalWith(1);
    const member = people[0]!;
    const [tpl] = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ title: "Water plants", time: "09:00", repeat: "daily", assignees: [owner.id] }));
    await board(owner.id, goal.id, "week");
    await reassignSharedTask(owner.id, tpl!.id, member.id);
    const rows = await db().select().from(s.tasks).where(eq(s.tasks.goalId, goal.id));
    expect(rows.every((r) => r.userId === member.id && r.assignedBy === owner.id)).toBe(true);
    const [rule] = await db().select().from(s.recurringRules).where(eq(s.recurringRules.id, tpl!.recurringRuleId!));
    expect(rule!.userId).toBe(member.id);
    // Members can't hand tasks to others, but joint tasks never move to one person.
    await expectError(reassignSharedTask(member.id, tpl!.id, owner.id), "forbidden");
    const joint = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ assignees: [owner.id, member.id] }));
    await expectError(reassignSharedTask(owner.id, joint[0]!.id, member.id), "invalid", /several people/);
  });

  it("edits every copy of a joint task, and only people with a say can edit", async () => {
    const { owner, people, goal } = await goalWith(2);
    const [a, b] = people;
    const rows = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ assignees: [a!.id, owner.id] }));
    await updateSharedTask(a!.id, await prefsOf(a!.id), rows[0]!.id, { title: "Run 5k", description: "", priority: "high", milestoneId: null, date: "2027-03-02", time: "06:30", durationMinutes: 40 });
    const after = await db().select().from(s.tasks).where(eq(s.tasks.jointId, rows[0]!.jointId!));
    expect(after.every((r) => r.title === "Run 5k" && r.priority === "high" && r.scheduledStart?.toISOString() === "2027-03-02T06:30:00.000Z")).toBe(true);
    // Another member who isn't doing it and didn't assign it can't.
    await expectError(updateSharedTask(b!.id, await prefsOf(b!.id), rows[0]!.id, { title: "x", description: "", priority: "low", milestoneId: null, date: null, time: null, durationMinutes: null }), "forbidden");
    await expectError(deleteSharedTask(b!.id, rows[0]!.id), "forbidden");
    // Deleting a joint task removes everyone's copy.
    await deleteSharedTask(owner.id, rows[0]!.id);
    expect(await db().select().from(s.tasks).where(eq(s.tasks.goalId, goal.id))).toHaveLength(0);
  });

  it("won't move a repeating task's first occurrence through an edit", async () => {
    const { owner, goal } = await goalWith(0);
    const [tpl] = await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ time: "07:00", repeat: "daily", assignees: [owner.id] }));
    await expectError(
      updateSharedTask(owner.id, await prefsOf(owner.id), tpl!.id, { title: "Go for a run", description: "", priority: "medium", milestoneId: null, date: DAY, time: "08:00", durationMinutes: null }),
      "invalid",
      /stop it repeating/,
    );
  });
});

describe("the board", () => {
  it("groups the day by person, shows undated and overdue tasks, and respects private task names", async () => {
    const { owner, people, goal } = await goalWith(2);
    const [a, b] = people;
    const P = await prefsOf(owner.id);
    await createSharedTask(owner.id, P, goal.id, task({ title: "Owner thing", assignees: [owner.id] }));
    await createSharedTask(owner.id, P, goal.id, task({ title: "For A", assignees: [a!.id] }));
    await createSharedTask(owner.id, P, goal.id, task({ title: "For B", assignees: [b!.id] }));
    await createSharedTask(owner.id, P, goal.id, task({ title: "A and B", assignees: [a!.id, b!.id] }));
    await createSharedTask(owner.id, P, goal.id, task({ title: "Someday", date: "", assignees: [a!.id] }));
    await createSharedTask(owner.id, P, goal.id, task({ title: "Missed", date: "2027-02-20", assignees: [a!.id] }));

    const full = await board(a!.id, goal.id);
    expect(full.items.map((i) => i.title).sort()).toEqual(["A and B", "For A", "For B", "Owner thing"]);
    expect(full.anytime.map((i) => i.title)).toEqual(["Someday"]);
    expect(full.earlier.map((i) => i.title)).toEqual(["Missed"]);
    expect(full.earlier[0]!.overdue).toBe(true);
    expect(full.canAssign).toBe(false);

    await updateSharedGoal(owner.id, goal.id, { ...goal, visibility: "summary", version: goal.version } as never);
    const priv = await board(a!.id, goal.id);
    expect(priv.showAll).toBe(false);
    expect(priv.items.map((i) => i.title).sort()).toEqual(["A and B", "For A"]);
    // Totals still count everyone.
    expect(priv.people.find((p) => p.userId === b!.id)).toMatchObject({ total: 2 });
    // Owners still see everything.
    expect((await board(owner.id, goal.id)).items).toHaveLength(4);
  });

  it("keeps a removed person's tasks visible but leaves them out of the people list", async () => {
    const { owner, people, goal } = await goalWith(1);
    await createSharedTask(owner.id, await prefsOf(owner.id), goal.id, task({ title: "Their task", assignees: [people[0]!.id] }));
    await removeParticipant(owner.id, goal.id, people[0]!.id);
    const b = await board(owner.id, goal.id);
    expect(b.people.map((p) => p.userId)).toEqual([owner.id]);
    expect(b.items.map((i) => i.title)).toEqual(["Their task"]);
    // And they can no longer add tasks.
    await expectError(createSharedTask(people[0]!.id, await prefsOf(people[0]!.id), goal.id, task({ assignees: [people[0]!.id] })), "not_found");
    const left = await db().select().from(s.tasks).where(and(eq(s.tasks.userId, people[0]!.id), eq(s.tasks.goalId, goal.id)));
    expect(left).toHaveLength(1);
  });
});
