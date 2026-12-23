import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { SharedTaskSchema, TogetherGoalSchema, type TogetherGoalInput } from "@/lib/validation/shared-goal";
import { getPreferences } from "@/server/services/account";
import { deleteComment, getContributions, getCoupleSpace, getFeed, postComment, toggleReaction } from "@/server/services/collaboration";
import { createGoal } from "@/server/services/goals";
import { listSharedGoalsTool } from "@/server/mcp/tools";
import {
  acceptInvite,
  addSharedMilestone,
  changeRole,
  createTogetherGoal,
  leaveGoal,
  recordSharedProgress,
  SharedGoalError,
  toggleSharedMilestone,
  updateSharedGoal,
} from "@/server/services/shared-goals";
import { createSharedTask, setSharedTaskDone } from "@/server/services/shared-tasks";
import { createTask, setTaskStatus } from "@/server/services/tasks";
import { TaskSchema } from "@/lib/validation/task";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const TODAY = "2027-03-03";
const draft = (over: Partial<Record<keyof TogetherGoalInput, unknown>> = {}): TogetherGoalInput =>
  TogetherGoalSchema.parse({ title: "Save for a trip", category: "finances", kind: "shared", startDate: "2027-01-01", targetDate: "2027-12-31", metricType: "numeric", unit: "$", startValue: 0, targetValue: 1000, ...over });

async function goalWith(others: number, over: Partial<Record<keyof TogetherGoalInput, unknown>> = {}) {
  const owner = await makeUser();
  const people = [];
  for (let i = 0; i < others; i++) people.push(await makeUser());
  const res = await createTogetherGoal(owner.id, draft({ invites: people.map((p) => p.email), ...over }));
  for (const [i, p] of people.entries()) await acceptInvite(p.id, { inviteId: res.sent[i]!.inviteId });
  return { owner, people, goal: res.goal };
}

const prefsOf = (id: string) => getPreferences(id);
const addTask = async (actor: string, goalId: string, over: Record<string, unknown>) =>
  createSharedTask(actor, await prefsOf(actor), goalId, SharedTaskSchema.parse({ title: "Do the thing", date: TODAY, ...over }));
const kinds = async (goalId: string) =>
  (await db().select().from(s.goalActivities).where(eq(s.goalActivities.goalId, goalId)).orderBy(s.goalActivities.createdAt)).map((a) => a.kind);

async function expectError(p: Promise<unknown>, code: SharedGoalError["code"], message?: RegExp) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(SharedGoalError);
  expect((err as SharedGoalError).code).toBe(code);
  if (message) expect((err as Error).message).toMatch(message);
}

describe("activity feed events", () => {
  it("records joins, tasks, progress, milestones and completion, and takes back undone ones", async () => {
    const { owner, people, goal } = await goalWith(1);
    const friend = people[0]!;
    const [t] = await addTask(owner.id, goal.id, { title: "Open a savings account", assignees: [friend.id] });
    await setSharedTaskDone(friend.id, await prefsOf(friend.id), t!.id, true);
    await recordSharedProgress(friend.id, goal.id, 250, "First deposit");
    const m = await addSharedMilestone(owner.id, goal.id, { title: "First $250", dueDate: null, weight: 1 });
    await toggleSharedMilestone(owner.id, m.id, true);
    expect(await kinds(goal.id)).toEqual(["participant_joined", "task_added", "task_completed", "progress_updated", "milestone_reached"]);

    // Undoing removes the event instead of adding noise.
    await setSharedTaskDone(friend.id, await prefsOf(friend.id), t!.id, false);
    await toggleSharedMilestone(owner.id, m.id, false);
    expect(await kinds(goal.id)).toEqual(["participant_joined", "task_added", "progress_updated"]);

    const [progress] = await db().select().from(s.goalActivities).where(and(eq(s.goalActivities.goalId, goal.id), eq(s.goalActivities.kind, "progress_updated")));
    expect(progress!.payload).toMatchObject({ from: 0, to: 250, unit: "$", note: "First deposit", pct: 25 });

    await updateSharedGoal(owner.id, goal.id, { ...goal, status: "completed", version: goal.version } as never);
    await leaveGoal(friend.id, goal.id);
    expect((await kinds(goal.id)).slice(-2)).toEqual(["goal_completed", "participant_left"]);
  });

  it("records task completions from My Day too, but never for personal goals", async () => {
    const { owner, goal } = await goalWith(0);
    const P = await prefsOf(owner.id);
    const shared = await createTask(owner.id, P, TaskSchema.parse({ title: "Shared from planner", goalId: goal.id }));
    await setTaskStatus(owner.id, P, shared.id, "done");
    expect(await kinds(goal.id)).toContain("task_completed");

    const personal = await createGoal(owner.id, {
      title: "Personal",
      description: "",
      level: "year",
      parentId: null,
      category: "health",
      direction: "increase",
      startDate: "2027-01-01",
      targetDate: "2027-12-31",
      metricType: "tasks",
      unit: "",
      startValue: 0,
      currentValue: 0,
      targetValue: null,
      priority: "medium",
      status: "active",
      weight: 1,
      estimatedHours: null,
    });
    const mine = await createTask(owner.id, P, TaskSchema.parse({ title: "Mine", goalId: personal.id }));
    await setTaskStatus(owner.id, P, mine.id, "done");
    expect(await db().select().from(s.goalActivities).where(eq(s.goalActivities.goalId, personal.id))).toHaveLength(0);
  });
});

describe("comments, cheers and reactions", () => {
  it("merges posts and events newest first, pages through them, and tells the right people", async () => {
    const { owner, people, goal } = await goalWith(2);
    const [a, b] = people;
    await recordSharedProgress(a!.id, goal.id, 100, "");
    let feed = await getFeed(owner.id, goal.id);
    const progress = feed.entries.find((e) => e.type === "activity" && e.kind === "progress_updated")!;

    await postComment(owner.id, goal.id, { body: "Nice one!", activityId: progress.id, isCheer: false });
    await postComment(b!.id, goal.id, { body: "Go team 💪", activityId: null, isCheer: true });
    feed = await getFeed(owner.id, goal.id);
    expect(feed.entries[0]).toMatchObject({ type: "post", body: "Go team 💪", isCheer: true, canDelete: true });
    const withComment = feed.entries.find((e) => e.id === progress.id);
    expect(withComment?.type === "activity" && withComment.comments.map((c) => c.body)).toEqual(["Nice one!"]);

    // The comment told the person whose update it was; the cheer told everyone else. Comments go
    // into the daily summary by default, so look in both places.
    const inbox = async (id: string) => [
      ...(await db().select().from(s.notifications).where(eq(s.notifications.userId, id))).map((n) => n.title),
      ...(await db().select().from(s.collabDigestItems).where(eq(s.collabDigestItems.userId, id))).map((n) => n.title),
    ];
    expect(await inbox(a!.id)).toEqual(expect.arrayContaining([expect.stringMatching(/commented on your update/), expect.stringMatching(/sent a cheer/)]));
    expect((await inbox(owner.id)).filter((t) => /sent a cheer/.test(t))).toHaveLength(1);
    expect((await inbox(b!.id)).filter((t) => /cheer|commented/.test(t))).toHaveLength(0);

    // Paging: 3 entries, one per page.
    const p1 = await getFeed(owner.id, goal.id, { limit: 2 });
    expect(p1.entries).toHaveLength(2);
    const p2 = await getFeed(owner.id, goal.id, { limit: 2, before: p1.nextBefore! });
    expect(p2.entries.length).toBeGreaterThan(0);
    expect(p2.entries.some((e) => p1.entries.some((x) => x.id === e.id))).toBe(false);
  });

  it("keeps the feed to participants and checks who may delete", async () => {
    const { owner, people, goal } = await goalWith(2);
    const [a, b] = people;
    const stranger = await makeUser();
    await expectError(getFeed(stranger.id, goal.id), "not_found");
    await expectError(postComment(stranger.id, goal.id, { body: "hi", activityId: null, isCheer: false }), "not_found");

    const other = await goalWith(0);
    const [otherAct] = await db().select().from(s.goalActivities).where(eq(s.goalActivities.goalId, goal.id));
    await expectError(postComment(other.owner.id, other.goal.id, { body: "x", activityId: otherAct!.id, isCheer: false }), "not_found");
    await expectError(postComment(a!.id, goal.id, { body: "x".repeat(1001), activityId: null, isCheer: false }), "invalid", /1000/);

    const c = await postComment(a!.id, goal.id, { body: "Mine", activityId: null, isCheer: false });
    await expectError(deleteComment(b!.id, c.id), "forbidden");
    await changeRole(owner.id, goal.id, b!.id, "admin");
    await deleteComment(b!.id, c.id);
    expect(await db().select().from(s.goalComments).where(eq(s.goalComments.id, c.id))).toHaveLength(0);
  });

  it("toggles reactions and tells the person once", async () => {
    const { owner, people, goal } = await goalWith(1);
    const friend = people[0]!;
    await recordSharedProgress(friend.id, goal.id, 50, "");
    const [act] = await db().select().from(s.goalActivities).where(and(eq(s.goalActivities.goalId, goal.id), eq(s.goalActivities.kind, "progress_updated")));
    expect(await toggleReaction(owner.id, act!.id, "🎉")).toBe(true);
    expect(await toggleReaction(owner.id, act!.id, "🔥")).toBe(true);
    expect(await toggleReaction(owner.id, act!.id, "🎉")).toBe(false);
    expect(await toggleReaction(owner.id, act!.id, "🎉")).toBe(true);
    const feed = await getFeed(friend.id, goal.id);
    const e = feed.entries.find((x) => x.id === act!.id);
    expect(e?.type === "activity" && e.reactions.map((r) => [r.emoji, r.count, r.mine])).toEqual([
      ["🔥", 1, false],
      ["🎉", 1, false],
    ]);
    // Reactions wait for the daily summary by default: saved once however often it's toggled.
    const notes = await db().select().from(s.collabDigestItems).where(eq(s.collabDigestItems.userId, friend.id));
    expect(notes.filter((n) => n.title.includes("reacted 🎉"))).toHaveLength(1);
    const stranger = await makeUser();
    await expectError(toggleReaction(stranger.id, act!.id, "🎉"), "not_found");
  });

  it("hides other people's task names from members when the goal keeps them private", async () => {
    const { owner, people, goal } = await goalWith(1);
    const [t] = await addTask(owner.id, goal.id, { title: "Secret surprise", assignees: [owner.id] });
    await setSharedTaskDone(owner.id, await prefsOf(owner.id), t!.id, true);
    await updateSharedGoal(owner.id, goal.id, { ...goal, visibility: "summary", version: goal.version } as never);
    const memberFeed = await getFeed(people[0]!.id, goal.id);
    const done = memberFeed.entries.find((e) => e.type === "activity" && e.kind === "task_completed");
    expect(done?.type === "activity" && done.payload.title).toBeUndefined();
    const ownerFeed = await getFeed(owner.id, goal.id);
    const own = ownerFeed.entries.find((e) => e.type === "activity" && e.kind === "task_completed");
    expect(own?.type === "activity" && own.payload.title).toBe("Secret surprise");
  });
});

describe("contributions", () => {
  it("credits each person's work, including 'one of us' tasks, progress added and cheers", async () => {
    const { owner, people, goal } = await goalWith(1, { kind: "couple" });
    const partner = people[0]!;
    const P = await prefsOf(owner.id);
    const Q = await prefsOf(partner.id);
    const [mine] = await addTask(owner.id, goal.id, { title: "Mine", assignees: [owner.id] });
    await setSharedTaskDone(owner.id, P, mine!.id, true);
    const joint = await addTask(owner.id, goal.id, { title: "Either", assignees: [owner.id, partner.id], jointMode: "any" });
    await setSharedTaskDone(partner.id, Q, joint.find((r) => r.userId === partner.id)!.id, true);
    await recordSharedProgress(partner.id, goal.id, 300, "");
    await recordSharedProgress(owner.id, goal.id, 250, "fix typo");
    await postComment(owner.id, goal.id, { body: "Yay", activityId: null, isCheer: true });

    const c = await getContributions(owner.id, goal.id, { today: new Date().toISOString().slice(0, 10), tz: "UTC", weekStartsOn: 1 });
    const by = Object.fromEntries(c.contributions.map((x) => [x.userId, x]));
    expect(c.totalDone).toBe(2);
    expect(by[owner.id]).toMatchObject({ tasksDone: 1, share: 50, valueAdded: -50, progressUpdates: 1, cheers: 1, streak: 1 });
    expect(by[partner.id]).toMatchObject({ tasksDone: 1, share: 50, valueAdded: 300, cheers: 0 });
    expect(c.weeks).toHaveLength(8);
    expect(c.weeks.at(-1)![owner.id]).toBe(1);
    expect(c.measured).toBe(true);
  });
});

describe("couples space", () => {
  it("shows both partners' days and shared goals, and nothing without a partner", async () => {
    const lonely = await makeUser();
    expect(await getCoupleSpace(lonely.id, { today: TODAY, tz: "UTC", weekStartsOn: 1 })).toBeNull();
    await createTogetherGoal(lonely.id, draft({ kind: "couple" }));
    const waiting = await getCoupleSpace(lonely.id, { today: TODAY, tz: "UTC", weekStartsOn: 1 });
    expect(waiting?.partner).toBeNull();
    expect(waiting?.goals).toHaveLength(1);

    const { owner, people, goal } = await goalWith(1, { kind: "couple", metricType: "tasks", targetValue: null, unit: "" });
    const partner = people[0]!;
    const [t] = await addTask(owner.id, goal.id, { title: "Call the florist", assignees: [partner.id] });
    await addTask(owner.id, goal.id, { title: "Book the venue", assignees: [owner.id] });
    await setSharedTaskDone(partner.id, await prefsOf(partner.id), t!.id, true);
    // A shared (not couple) goal with the same person doesn't count.
    await goalWith(0);

    const space = await getCoupleSpace(owner.id, { today: TODAY, tz: "UTC", weekStartsOn: 1 });
    expect(space!.partner!.userId).toBe(partner.id);
    expect(space!.goals.map((g) => g.goal.id)).toEqual([goal.id]);
    const [me, them] = space!.days;
    expect(me).toMatchObject({ userId: owner.id, weekDone: 0, weekTotal: 1 });
    expect(me!.today.map((x) => x.title)).toEqual(["Book the venue"]);
    expect(them).toMatchObject({ userId: partner.id, weekDone: 1, weekTotal: 1, weekPct: 100 });
    expect(space!.activity.map((a) => a.type === "activity" && a.kind)).toContain("task_completed");
    expect(space!.combinedPct).toBe(50);
  });
});

describe("outside apps", () => {
  it("lists shared goals with overall progress only", async () => {
    const { owner, people, goal } = await goalWith(1);
    await addTask(owner.id, goal.id, { title: "Private detail", assignees: [people[0]!.id] });
    const res = await listSharedGoalsTool({ userId: people[0]!.id, prefs: await prefsOf(people[0]!.id) });
    expect(res.goals).toEqual([expect.objectContaining({ id: goal.id, title: "Save for a trip", kind: "shared", myRole: "member", people: 2, myOpenTasks: 1 })]);
    expect(JSON.stringify(res)).not.toContain("Private detail");
    expect(JSON.stringify(res)).not.toContain(owner.email);
  });
});
