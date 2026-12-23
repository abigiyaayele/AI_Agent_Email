import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { SharedGoalSettingsSchema, SharedMilestoneSchema, SharedTaskSchema, TogetherGoalSchema, type TogetherGoalInput } from "@/lib/validation/shared-goal";
import { getPreferences } from "@/server/services/account";
import { deliverDuePushes, getCollabPreferences, notify, saveCollabPreferences, sendDigests, setGoalMuted } from "@/server/services/collab-notify";
import { getMilestonesView, listGoalHistory, snapshotSharedGoals } from "@/server/services/goal-progress";
import { acceptInvite, addSharedMilestone, createTogetherGoal, SharedGoalError, toggleSharedMilestone, updateSharedGoal } from "@/server/services/shared-goals";
import { createSharedTask, setSharedTaskDone } from "@/server/services/shared-tasks";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const TODAY = "2027-03-03";
const draft = (over: Partial<Record<keyof TogetherGoalInput, unknown>> = {}): TogetherGoalInput =>
  TogetherGoalSchema.parse({ title: "Save for a trip", category: "finances", kind: "shared", startDate: "2027-01-01", targetDate: "2027-12-31", metricType: "milestones", ...over });

async function goalWith(others: number, over: Partial<Record<keyof TogetherGoalInput, unknown>> = {}) {
  const owner = await makeUser();
  const people = [];
  for (let i = 0; i < others; i++) people.push(await makeUser());
  const res = await createTogetherGoal(owner.id, draft({ invites: people.map((p) => p.email), ...over }));
  for (const [i, p] of people.entries()) await acceptInvite(p.id, { inviteId: res.sent[i]!.inviteId });
  // Joining sends the inviter a note; clear it so each test counts only its own.
  await db().delete(s.notifications);
  return { owner, people, goal: res.goal };
}

async function completeGoal(ownerId: string, goalId: string) {
  const [g] = await db().select().from(s.goals).where(eq(s.goals.id, goalId));
  await updateSharedGoal(ownerId, goalId, SharedGoalSettingsSchema.parse({ ...g, targetValue: g!.targetValue ?? "", status: "completed" }));
}

const milestone = (over: Record<string, unknown>) => SharedMilestoneSchema.parse({ title: "Checkpoint", ...over });
const inbox = (userId: string) => db().select().from(s.notifications).where(eq(s.notifications.userId, userId));
const waiting = (userId: string) => db().select().from(s.collabDigestItems).where(and(eq(s.collabDigestItems.userId, userId), isNull(s.collabDigestItems.sentAt)));

async function expectError(p: Promise<unknown>, code: SharedGoalError["code"], message?: RegExp) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(SharedGoalError);
  expect((err as SharedGoalError).code).toBe(code);
  if (message) expect((err as Error).message).toMatch(message);
}

describe("monthly objectives and assigned milestones", () => {
  it("saves an objective for a month, checks the assignee and who may add one", async () => {
    const { owner, people, goal } = await goalWith(1);
    const friend = people[0]!;
    const o = await addSharedMilestone(owner.id, goal.id, milestone({ kind: "objective", title: "Save $500", month: "2027-02", assigneeId: friend.id, targetValue: 500 }));
    expect(o).toMatchObject({ kind: "objective", periodStart: "2027-02-01", periodEnd: "2027-02-28", dueDate: "2027-02-28", assigneeId: friend.id, targetValue: 500 });

    const stranger = await makeUser();
    await expectError(addSharedMilestone(owner.id, goal.id, milestone({ assigneeId: stranger.id })), "invalid", /in this goal/);
    await expectError(addSharedMilestone(friend.id, goal.id, milestone({})), "forbidden");
    expect(SharedMilestoneSchema.safeParse({ title: "x", kind: "objective" }).success).toBe(false);
  });

  it("lets the assignee, an owner or an admin tick off an assigned one, and anyone a shared one", async () => {
    const { owner, people, goal } = await goalWith(2);
    const [a, b] = people;
    const mine = await addSharedMilestone(owner.id, goal.id, milestone({ title: "A's part", assigneeId: a!.id }));
    const shared = await addSharedMilestone(owner.id, goal.id, milestone({ title: "Together" }));
    await expectError(toggleSharedMilestone(b!.id, mine.id, true), "forbidden", /belongs to/);
    await toggleSharedMilestone(b!.id, shared.id, true);
    await toggleSharedMilestone(a!.id, mine.id, true);
    const [row] = await db().select().from(s.goalMilestones).where(eq(s.goalMilestones.id, mine.id));
    expect(row!.completedBy).toBe(a!.id);
    // Owners can tick anyone's.
    await toggleSharedMilestone(owner.id, mine.id, false);
    const [after] = await db().select().from(s.goalMilestones).where(eq(s.goalMilestones.id, mine.id));
    expect(after).toMatchObject({ completedAt: null, completedBy: null });
  });

  it("builds the Milestones tab: timeline, objectives by month, chart and record", async () => {
    const { owner, people, goal } = await goalWith(1);
    const friend = people[0]!;
    const early = await addSharedMilestone(owner.id, goal.id, milestone({ title: "Early", dueDate: "2027-12-01" }));
    await addSharedMilestone(owner.id, goal.id, milestone({ title: "Missed", dueDate: "2027-02-01" }));
    await addSharedMilestone(owner.id, goal.id, milestone({ title: "Next", dueDate: "2027-05-01" }));
    const obj = await addSharedMilestone(owner.id, goal.id, milestone({ kind: "objective", title: "March reading", month: "2027-03", assigneeId: friend.id }));
    await createSharedTask(owner.id, await getPreferences(owner.id), goal.id, SharedTaskSchema.parse({ title: "Read chapter 1", milestoneId: obj.id, date: TODAY, assignees: [friend.id] }));
    await toggleSharedMilestone(owner.id, early.id, true);

    const v = await getMilestonesView(friend.id, goal.id, { today: TODAY, tz: "UTC" });
    expect(v.milestones.map((m) => [m.title, m.state])).toEqual([
      ["Missed", "overdue"],
      ["Next", "current"],
      ["Early", "done"],
    ]);
    expect(v.milestones.find((m) => m.title === "Early")).toMatchObject({ onTime: true, completedBy: expect.stringMatching(/User/) });
    expect(v.objectives).toHaveLength(1);
    expect(v.objectives[0]!.month).toBe("2027-03");
    expect(v.objectives[0]!.items[0]).toMatchObject({ title: "March reading", tasksTotal: 1, tasksDone: 0, canToggle: true, assignee: { id: friend.id } });
    expect(v.stats).toMatchObject({ milestonesDone: 1, milestonesTotal: 3, onTime: 1, overdue: 1, objectivesTotal: 1 });
    expect(v.manage).toBe(false);
    expect(v.chart.length).toBeGreaterThan(0);
    expect(v.months[0]).toBe("2027-01");
    await expectError(getMilestonesView((await makeUser()).id, goal.id, { today: TODAY, tz: "UTC" }), "not_found");
  });
});

describe("notification choices", () => {
  it("tells the others straight away about a milestone, and saves finished tasks for the summary", async () => {
    const { owner, people, goal } = await goalWith(1);
    const friend = people[0]!;
    const m = await addSharedMilestone(owner.id, goal.id, milestone({ title: "Halfway" }));
    await toggleSharedMilestone(owner.id, m.id, true);
    const notes = await inbox(friend.id);
    expect(notes.map((n) => [n.eventKind, n.title])).toEqual([["milestone", expect.stringMatching(/reached “Halfway”/)]]);
    expect(notes[0]!.pushAfter).not.toBeNull();
    expect(await inbox(owner.id)).toHaveLength(0);

    const [t] = await createSharedTask(owner.id, await getPreferences(owner.id), goal.id, SharedTaskSchema.parse({ title: "Book flights", date: TODAY, assignees: [owner.id] }));
    await setSharedTaskDone(owner.id, await getPreferences(owner.id), t!.id, true);
    expect((await waiting(friend.id)).map((w) => w.title)).toEqual([expect.stringMatching(/finished “Book flights”/)]);

    // Reopening the task takes its summary line back.
    await setSharedTaskDone(owner.id, await getPreferences(owner.id), t!.id, false);
    expect(await waiting(friend.id)).toHaveLength(0);

    // Unticking the milestone drops it too (its inbox item stays, it was already shown).
    await toggleSharedMilestone(owner.id, m.id, false);
    expect(await db().select().from(s.goalActivities).where(eq(s.goalActivities.subjectId, m.id))).toHaveLength(0);
  });

  it("respects off, daily summary and a muted goal", async () => {
    const { owner, people, goal } = await goalWith(1);
    const friend = people[0]!;
    await saveCollabPreferences(friend.id, { milestone: "off", goal_completed: "digest" });
    expect(await getCollabPreferences(friend.id)).toEqual(expect.arrayContaining([{ eventKind: "milestone", frequency: "off" }]));
    const m = await addSharedMilestone(owner.id, goal.id, milestone({}));
    await toggleSharedMilestone(owner.id, m.id, true);
    expect(await inbox(friend.id)).toHaveLength(0);
    expect(await waiting(friend.id)).toHaveLength(0);

    await completeGoal(owner.id, goal.id);
    expect((await waiting(friend.id)).map((w) => w.eventKind)).toEqual(["goal_completed"]);

    // Muted: nothing at all about this goal, but it's only for that person.
    expect(await setGoalMuted(friend.id, goal.id, true)).toBe(true);
    await notify(friend.id, { event: "assigned", fireKey: "t1", title: "x", body: "", url: "/", goalId: goal.id });
    expect(await inbox(friend.id)).toHaveLength(0);
    await notify(owner.id, { event: "assigned", fireKey: "t2", title: "x", body: "", url: "/", goalId: goal.id });
    expect(await inbox(owner.id)).toHaveLength(1);
    expect(await setGoalMuted((await makeUser()).id, goal.id, true)).toBe(false);
  });

  it("holds push until quiet hours end and caps instant notifications at ten a day", async () => {
    const u = await makeUser();
    // Quiet all day except one minute, so "now" is inside the window.
    const now = new Date();
    const hhmm = (d: Date) => d.toISOString().slice(11, 16);
    await db()
      .update(s.userPreferences)
      .set({ sleepStart: hhmm(new Date(now.getTime() - 60 * 60_000)), sleepEnd: hhmm(new Date(now.getTime() + 60 * 60_000)) })
      .where(eq(s.userPreferences.userId, u.id));
    await notify(u.id, { event: "assigned", fireKey: "q1", title: "Quiet", body: "", url: "/" });
    const [held] = await inbox(u.id);
    expect(held!.pushAfter!.getTime()).toBeGreaterThan(now.getTime() + 50 * 60_000);
    expect(await deliverDuePushes(now)).toBe(0);
    expect(await deliverDuePushes(new Date(now.getTime() + 2 * 60 * 60_000))).toBe(1);
    expect((await inbox(u.id))[0]!.pushAfter).toBeNull();

    for (let i = 0; i < 11; i++) await notify(u.id, { event: "assigned", fireKey: `cap${i}`, title: `n${i}`, body: "", url: "/" });
    expect(await inbox(u.id)).toHaveLength(10);
    expect((await waiting(u.id)).map((w) => w.title)).toEqual(["n9", "n10"]);
  });

  it("sends one daily summary per person per day after their review time", async () => {
    const u = await makeUser();
    for (let i = 0; i < 3; i++) await notify(u.id, { event: "comments", fireKey: `c${i}`, title: `Comment ${i}`, body: "", url: "/" });
    expect(await waiting(u.id)).toHaveLength(3);
    // Default review time 20:00, sleep 23:00-07:00, time zone UTC.
    expect(await sendDigests(new Date("2030-01-01T12:00:00Z"))).toBe(0);
    const evening = new Date("2030-01-01T20:30:00Z");
    const [first, second] = await Promise.all([sendDigests(evening), sendDigests(evening)]);
    expect(first! + second!).toBe(1);
    const digest = (await inbox(u.id)).filter((n) => n.fireKey.startsWith("digest:"));
    expect(digest).toHaveLength(1);
    expect(digest[0]!.title).toBe("3 updates from your shared goals");
    expect(await waiting(u.id)).toHaveLength(0);

    // Something new the same evening waits for tomorrow.
    await notify(u.id, { event: "comments", fireKey: "late", title: "Late one", body: "", url: "/" });
    expect(await sendDigests(new Date("2030-01-01T21:00:00Z"))).toBe(0);
    expect(await sendDigests(new Date("2030-01-02T20:05:00Z"))).toBe(1);
  });
});

describe("history and daily snapshots", () => {
  it("takes one automatic snapshot per goal per day, however often it runs", async () => {
    const { goal } = await goalWith(1);
    const other = await goalWith(0);
    const now = new Date("2030-05-05T03:00:00Z");
    const before = await db().select().from(s.progressSnapshots);
    await Promise.all([snapshotSharedGoals(now), snapshotSharedGoals(now)]);
    await snapshotSharedGoals(new Date("2030-05-05T22:00:00Z"));
    const auto = (await db().select().from(s.progressSnapshots)).filter((x) => !before.some((b) => b.id === x.id));
    expect(auto.filter((x) => x.goalId === goal.id)).toHaveLength(1);
    expect(auto.filter((x) => x.goalId === other.goal.id)).toHaveLength(1);
    expect(await snapshotSharedGoals(new Date("2030-05-06T03:00:00Z"))).toBe(2);
  });

  it("lists finished goals with their final numbers", async () => {
    const { owner, people, goal } = await goalWith(1);
    const active = await goalWith(0);
    const m = await addSharedMilestone(owner.id, goal.id, milestone({}));
    await toggleSharedMilestone(people[0]!.id, m.id, true);
    await completeGoal(owner.id, goal.id);
    const h = await listGoalHistory(owner.id, TODAY);
    expect(h.map((x) => x.goal.id)).toEqual([goal.id]);
    expect(h[0]).toMatchObject({ milestonesDone: 1, milestonesTotal: 1, early: true });
    expect(h[0]!.days).toBeGreaterThan(0);
    expect((await listGoalHistory(active.owner.id, TODAY)).length).toBe(0);
  });
});
