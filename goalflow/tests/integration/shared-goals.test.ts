import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { TaskSchema } from "@/lib/validation/task";
import { TogetherGoalSchema, type TogetherGoalInput } from "@/lib/validation/shared-goal";
import { deleteAccount, getPreferences } from "@/server/services/account";
import { loadGoalForest, updateGoal } from "@/server/services/goals";
import { createTask, setTaskStatus } from "@/server/services/tasks";
import { goalOptions } from "@/server/services/task-view";
import {
  acceptInvite,
  addSharedMilestone,
  changeRole,
  createInviteLink,
  createTogetherGoal,
  declineInvite,
  deleteSharedGoal,
  getInvitePreview,
  getSharedGoalDetail,
  inviteParticipants,
  leaveGoal,
  listMyInvitations,
  listSharedGoals,
  recordSharedProgress,
  removeParticipant,
  revokeInvite,
  searchConnections,
  shareGoal,
  SharedGoalError,
  toggleSharedMilestone,
  transferOwnership,
  updateSharedGoal,
} from "@/server/services/shared-goals";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const TODAY = "2026-06-01";
const draft = (over: Partial<Record<keyof TogetherGoalInput, unknown>> = {}): TogetherGoalInput =>
  TogetherGoalSchema.parse({
    title: "Save for our wedding",
    category: "finances",
    kind: "shared",
    startDate: "2026-01-01",
    targetDate: "2026-12-31",
    metricType: "numeric",
    unit: "$",
    startValue: 0,
    targetValue: 10000,
    ...over,
  });

const tokenOf = (url: string) => decodeURIComponent(url.split("/invite/")[1]!);

async function expectError(p: Promise<unknown>, code: SharedGoalError["code"], message?: RegExp) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(SharedGoalError);
  expect((err as SharedGoalError).code).toBe(code);
  if (message) expect((err as Error).message).toMatch(message);
}

/** Owner creates a shared goal and `others` join it as members through direct invites. */
async function goalWith(others: number, over: Partial<Record<keyof TogetherGoalInput, unknown>> = {}) {
  const owner = await makeUser();
  const people = [];
  for (let i = 0; i < others; i++) people.push(await makeUser());
  const res = await createTogetherGoal(owner.id, draft({ invites: people.map((p) => p.email), ...over }));
  for (const [i, p] of people.entries()) await acceptInvite(p.id, { inviteId: res.sent[i]!.inviteId });
  return { owner, people, goal: res.goal };
}

describe("creating shared goals", () => {
  it("makes the creator the owner, saves milestones and invites people by email", async () => {
    const owner = await makeUser();
    const friend = await makeUser();
    const res = await createTogetherGoal(
      owner.id,
      draft({
        purpose: "Start married life without debt",
        milestones: [{ title: "First $2,500", dueDate: "2026-03-31" }, { title: "Halfway", dueDate: "" }],
        invites: [friend.email.toUpperCase(), "not-yet@example.com", owner.email],
      }),
    );
    expect(res.goal.kind).toBe("shared");
    expect(res.goal.level).toBe("year");
    expect(res.goal.userId).toBe(owner.id);
    const [p] = await db().select().from(s.goalParticipants).where(eq(s.goalParticipants.goalId, res.goal.id));
    expect(p).toMatchObject({ userId: owner.id, role: "owner", status: "active" });
    expect(res.sent.map((x) => x.email).sort()).toEqual([friend.email.toLowerCase(), "not-yet@example.com"].sort());
    expect(res.sent.find((x) => x.email === friend.email.toLowerCase())!.userId).toBe(friend.id);
    expect(res.skipped).toEqual([{ email: owner.email.toLowerCase(), reason: "That's your own email." }]);
    const ms = await db().select().from(s.goalMilestones).where(eq(s.goalMilestones.goalId, res.goal.id));
    expect(ms.map((m) => m.title)).toEqual(["First $2,500", "Halfway"]);
    // The registered friend gets an inbox item; tokens are stored only as hashes.
    const notes = await db().select().from(s.notifications).where(eq(s.notifications.userId, friend.id));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.url).toBe("/together/invitations");
    const invites = await db().select().from(s.goalInvitations).where(eq(s.goalInvitations.goalId, res.goal.id));
    for (const inv of invites) expect(res.sent.some((x) => x.url.includes(inv.tokenHash))).toBe(false);
  });

  it("keeps shared goals out of the personal hierarchy but offers them for task links", async () => {
    const { owner, people, goal } = await goalWith(1);
    const forest = await loadGoalForest(owner.id, TODAY);
    expect(forest.goals.find((g) => g.id === goal.id)).toBeUndefined();
    for (const u of [owner, people[0]!]) {
      const opts = await goalOptions(u.id);
      expect(opts.find((o) => o.id === goal.id)?.title).toBe("Save for our wedding (shared)");
    }
    // The personal goal service refuses to edit a shared goal.
    await expect(updateGoal(owner.id, goal.id, { ...goal, parentId: null, estimatedHours: null } as never)).rejects.toThrow("Goal not found");
  });

  it("turns a top-level personal goal into a shared one", async () => {
    const u = await makeUser();
    const res = await createTogetherGoal(u.id, draft({ kind: "personal" }));
    expect(res.goal.kind).toBe("personal");
    const shared = await shareGoal(u.id, res.goal.id, "couple");
    expect(shared.kind).toBe("couple");
    expect((await listSharedGoals(u.id, TODAY)).map((c) => c.goal.id)).toEqual([res.goal.id]);
    const stranger = await makeUser();
    await expectError(shareGoal(stranger.id, res.goal.id, "shared"), "not_found");
  });
});

describe("access control", () => {
  it("hides a shared goal from people who are not in it", async () => {
    const { goal } = await goalWith(1);
    const stranger = await makeUser();
    await expectError(getSharedGoalDetail(stranger.id, goal.id, TODAY), "not_found");
    await expectError(inviteParticipants(stranger.id, goal.id, ["x@example.com"], "member"), "not_found");
    await expectError(createInviteLink(stranger.id, goal.id, { maxUses: 5, days: 7 }), "not_found");
    await expectError(recordSharedProgress(stranger.id, goal.id, 100, ""), "not_found");
    await expectError(deleteSharedGoal(stranger.id, goal.id), "not_found");
    expect(await listSharedGoals(stranger.id, TODAY)).toEqual([]);
    await expect(
      createTask(stranger.id, await getPreferences(stranger.id), TaskSchema.parse({ title: "Sneak in", goalId: goal.id })),
    ).rejects.toThrow("Linked goal not found");
  });

  it("lets members contribute but not manage", async () => {
    const { owner, people, goal } = await goalWith(2);
    const [a, b] = people as [typeof owner, typeof owner];
    const detail = await getSharedGoalDetail(a.id, goal.id, TODAY);
    expect(detail.role).toBe("member");
    expect(detail.invites).toEqual([]);
    await recordSharedProgress(a.id, goal.id, 300, "First deposit");
    await expectError(
      updateSharedGoal(a.id, goal.id, { ...draft(), status: "active", version: goal.version } as never),
      "forbidden",
    );
    await expectError(inviteParticipants(a.id, goal.id, ["x@example.com"], "member"), "forbidden");
    await expectError(removeParticipant(a.id, goal.id, b.id), "forbidden");
    await expectError(changeRole(a.id, goal.id, b.id, "admin"), "forbidden");
    await expectError(addSharedMilestone(a.id, goal.id, { title: "M", dueDate: null, weight: 1 }), "forbidden");
    await expectError(deleteSharedGoal(a.id, goal.id), "forbidden");
    await expectError(transferOwnership(a.id, goal.id, b.id), "forbidden");
    // Admins manage members, but not other admins or roles.
    await changeRole(owner.id, goal.id, a.id, "admin");
    await removeParticipant(a.id, goal.id, b.id);
    await expectError(getSharedGoalDetail(b.id, goal.id, TODAY), "not_found");
    await expectError(changeRole(a.id, goal.id, owner.id, "member"), "forbidden");
    await expectError(removeParticipant(a.id, goal.id, owner.id), "forbidden");
    await expectError(inviteParticipants(a.id, goal.id, ["boss@example.com"], "admin"), "forbidden", /Only the owner/);
  });

  it("refuses a stale settings save so concurrent edits are not lost", async () => {
    const { owner, people, goal } = await goalWith(1);
    await changeRole(owner.id, goal.id, people[0]!.id, "admin");
    const base = { ...draft(), status: "active" as const, version: goal.version };
    const saved = await updateSharedGoal(owner.id, goal.id, { ...base, title: "Wedding fund" });
    expect(saved.version).toBe(goal.version + 1);
    await expectError(updateSharedGoal(people[0]!.id, goal.id, { ...base, title: "Honeymoon" }), "conflict", /Someone else changed/);
    const [g] = await db().select().from(s.goals).where(eq(s.goals.id, goal.id));
    expect(g!.title).toBe("Wedding fund");
  });

  it("hides other people's task names when the goal shows totals only", async () => {
    const { owner, people, goal } = await goalWith(1, { visibility: "summary" });
    const member = people[0]!;
    await createTask(owner.id, await getPreferences(owner.id), TaskSchema.parse({ title: "Book the venue", goalId: goal.id }));
    await createTask(member.id, await getPreferences(member.id), TaskSchema.parse({ title: "Compare photographers", goalId: goal.id }));
    const asMember = await getSharedGoalDetail(member.id, goal.id, TODAY);
    expect(asMember.tasksHidden).toBe(true);
    expect(asMember.tasks.map((t) => t.title)).toEqual(["Compare photographers"]);
    expect(asMember.people.map((p) => p.open)).toEqual([1, 1]);
    const asOwner = await getSharedGoalDetail(owner.id, goal.id, TODAY);
    expect(asOwner.tasks).toHaveLength(2);
  });
});

describe("invitations", () => {
  it("accepts a direct invite once, only for the account it was sent to", async () => {
    const owner = await makeUser();
    const friend = await makeUser();
    const other = await makeUser();
    const res = await createTogetherGoal(owner.id, draft({ invites: [friend.email] }));
    const token = tokenOf(res.sent[0]!.url);

    const preview = await getInvitePreview(token, other);
    expect(preview).toMatchObject({ title: "Save for our wedding", state: "valid", forSomeoneElse: true, alreadyIn: false, people: 1 });
    await expectError(acceptInvite(other.id, { token }), "forbidden", /different account/);
    await expectError(acceptInvite(other.id, { inviteId: res.sent[0]!.inviteId }), "not_found");

    expect((await listMyInvitations(friend.id)).map((i) => i.goal.id)).toEqual([res.goal.id]);
    const joined = await acceptInvite(friend.id, { token });
    expect(joined).toEqual({ goalId: res.goal.id, joined: true });
    expect(await listMyInvitations(friend.id)).toEqual([]);
    await expectError(acceptInvite(friend.id, { token }), "invalid", /already been used/);
    // The owner hears about it.
    const ownerNotes = await db().select().from(s.notifications).where(eq(s.notifications.userId, owner.id));
    expect(ownerNotes.map((n) => n.title)).toEqual([`${friend.name} joined your goal`]);
  });

  it("lets someone without an account join after signing up with the invited email", async () => {
    const owner = await makeUser();
    const res = await createTogetherGoal(owner.id, draft({ invites: ["newcomer@example.com"] }));
    expect(res.sent[0]!.userId).toBeNull();
    const { registerUser } = await import("@/server/services/account");
    const newcomer = await registerUser({ name: "New", email: "Newcomer@Example.com", password: "correct-horse-battery", timezone: "UTC" });
    expect((await listMyInvitations(newcomer.id)).length).toBe(1);
    await acceptInvite(newcomer.id, { token: tokenOf(res.sent[0]!.url) });
    expect((await getSharedGoalDetail(newcomer.id, res.goal.id, TODAY)).people).toHaveLength(2);
  });

  it("refuses expired, revoked and declined invitations", async () => {
    const owner = await makeUser();
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    const res = await createTogetherGoal(owner.id, draft({ invites: [a.email, b.email, c.email] }));
    await db()
      .update(s.goalInvitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(s.goalInvitations.id, res.sent[0]!.inviteId));
    await expectError(acceptInvite(a.id, { token: tokenOf(res.sent[0]!.url) }), "invalid", /expired/);
    await revokeInvite(owner.id, res.sent[1]!.inviteId);
    await expectError(acceptInvite(b.id, { token: tokenOf(res.sent[1]!.url) }), "invalid", /withdrawn/);
    await declineInvite(c.id, res.sent[2]!.inviteId);
    await expectError(acceptInvite(c.id, { inviteId: res.sent[2]!.inviteId }), "invalid", /declined/);
    expect((await getSharedGoalDetail(owner.id, res.goal.id, TODAY)).people).toHaveLength(1);
  });

  it("replaces an earlier invite to the same person with a fresh one", async () => {
    const owner = await makeUser();
    const friend = await makeUser();
    const res = await createTogetherGoal(owner.id, draft({ invites: [friend.email] }));
    const again = await inviteParticipants(owner.id, res.goal.id, [friend.email], "member");
    await expectError(acceptInvite(friend.id, { token: tokenOf(res.sent[0]!.url) }), "invalid", /withdrawn/);
    await acceptInvite(friend.id, { token: tokenOf(again.sent[0]!.url) });
    const second = await inviteParticipants(owner.id, res.goal.id, [friend.email], "member");
    expect(second.sent).toEqual([]);
    expect(second.skipped[0]!.reason).toMatch(/Already part/);
  });

  it("limits link invites by uses and keeps removed people out", async () => {
    const owner = await makeUser();
    const res = await createTogetherGoal(owner.id, draft());
    const link = await createInviteLink(owner.id, res.goal.id, { maxUses: 2, days: 7 });
    const token = tokenOf(link.url);
    const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
    await acceptInvite(a.id, { token });
    await acceptInvite(a.id, { token }); // already in: no extra use
    await acceptInvite(b.id, { token });
    await expectError(acceptInvite(c.id, { token }), "invalid", /as many times/);
    // Links never work through the in-app (by id) accept.
    await expectError(acceptInvite(c.id, { inviteId: link.id }), "not_found");

    const link2 = await createInviteLink(owner.id, res.goal.id, { maxUses: 10, days: 7 });
    await removeParticipant(owner.id, res.goal.id, a.id);
    await expectError(acceptInvite(a.id, { token: tokenOf(link2.url) }), "forbidden", /removed/);
    // A personal invitation can bring them back.
    const back = await inviteParticipants(owner.id, res.goal.id, [a.email], "member");
    await acceptInvite(a.id, { inviteId: back.sent[0]!.inviteId });
    expect((await getSharedGoalDetail(a.id, res.goal.id, TODAY)).role).toBe("member");
  });

  it("keeps a couples goal to two people", async () => {
    const owner = await makeUser();
    const [partner, third] = [await makeUser(), await makeUser()];
    expect(() => draft({ kind: "couple", invites: [partner.email, third.email] })).toThrow(/two people/);
    const res = await createTogetherGoal(owner.id, draft({ kind: "couple", invites: [partner.email] }));
    const extra = await inviteParticipants(owner.id, res.goal.id, [third.email], "member");
    expect(extra.sent).toEqual([]);
    expect(extra.skipped[0]!.reason).toMatch(/two people/);
    const link = await createInviteLink(owner.id, res.goal.id, { maxUses: 10, days: 7 });
    expect(link.maxUses).toBe(1);
    await acceptInvite(third.id, { token: tokenOf(link.url) });
    await expectError(acceptInvite(partner.id, { inviteId: res.sent[0]!.inviteId }), "invalid", /two people/);
  });

  it("rate limits invitations per person per day", async () => {
    const owner = await makeUser();
    const res = await createTogetherGoal(owner.id, draft());
    const emails = Array.from({ length: 20 }, (_, i) => `p${i}@example.com`);
    await inviteParticipants(owner.id, res.goal.id, emails, "member");
    await expectError(
      inviteParticipants(owner.id, res.goal.id, emails.map((e) => `again-${e}`), "member"),
      "invalid",
      /maximum of 30 invitations/,
    );
  });
});

describe("people", () => {
  it("lets members leave, keeps the owner until ownership is transferred", async () => {
    const { owner, people, goal } = await goalWith(2);
    const [a, b] = people as [typeof owner, typeof owner];
    await expectError(leaveGoal(owner.id, goal.id), "invalid", /Transfer ownership/);
    await leaveGoal(b.id, goal.id);
    await expectError(getSharedGoalDetail(b.id, goal.id, TODAY), "not_found");
    await transferOwnership(owner.id, goal.id, a.id);
    const [g] = await db().select().from(s.goals).where(eq(s.goals.id, goal.id));
    expect(g!.userId).toBe(a.id);
    const detail = await getSharedGoalDetail(owner.id, goal.id, TODAY);
    expect(detail.role).toBe("admin");
    expect(detail.people.find((p) => p.userId === a.id)!.role).toBe("owner");
    await leaveGoal(owner.id, goal.id);
    await expectError(leaveGoal(a.id, goal.id), "invalid", /only one/);
  });

  it("finds people you already share a goal with, and nobody else", async () => {
    const { owner, people } = await goalWith(1);
    await makeUser();
    const found = await searchConnections(owner.id, people[0]!.name.slice(0, 5));
    expect(found.map((f) => f.id)).toEqual([people[0]!.id]);
    expect(await searchConnections(owner.id, "nobody-matches")).toEqual([]);
    expect(await searchConnections(owner.id, "%")).toEqual([]);
  });

  it("hands shared goals to the next person when the owner deletes their account", async () => {
    const { owner, people, goal } = await goalWith(2);
    const [a, b] = people as [typeof owner, typeof owner];
    await changeRole(owner.id, goal.id, b.id, "admin");
    const solo = await createTogetherGoal(owner.id, draft({ title: "Solo shared" }));
    await deleteAccount(owner.id, "correct-horse-battery");
    const [g] = await db().select().from(s.goals).where(eq(s.goals.id, goal.id));
    expect(g!.userId).toBe(b.id);
    expect((await getSharedGoalDetail(a.id, goal.id, TODAY)).people.map((p) => [p.userId, p.role])).toEqual([
      [b.id, "owner"],
      [a.id, "member"],
    ]);
    expect(await db().select().from(s.goals).where(eq(s.goals.id, solo.goal.id))).toEqual([]);
  });
});

describe("progress across participants", () => {
  it("counts everyone's linked tasks and milestones, and records who updated the value", async () => {
    const { owner, people, goal } = await goalWith(1, { metricType: "tasks" });
    const member = people[0]!;
    const t1 = await createTask(owner.id, await getPreferences(owner.id), TaskSchema.parse({ title: "Venue", goalId: goal.id, estimatedMinutes: "60" }));
    await createTask(member.id, await getPreferences(member.id), TaskSchema.parse({ title: "Photos", goalId: goal.id, estimatedMinutes: "60" }));
    await setTaskStatus(owner.id, await getPreferences(owner.id), t1.id, "done");
    const [card] = await listSharedGoals(member.id, TODAY);
    expect(card!.progress.pct).toBe(50);
    expect(card!.people.map((p) => [p.userId, p.done, p.open])).toEqual([
      [owner.id, 1, 0],
      [member.id, 0, 1],
    ]);

    const numeric = await goalWith(1);
    await recordSharedProgress(numeric.people[0]!.id, numeric.goal.id, 2500, "Bonus");
    const detail = await getSharedGoalDetail(numeric.owner.id, numeric.goal.id, TODAY);
    expect(detail.progress.pct).toBe(25);
    expect(detail.snapshots.at(-1)).toMatchObject({ value: 2500, note: "Bonus", byName: numeric.people[0]!.name });

    const ms = await addSharedMilestone(numeric.owner.id, numeric.goal.id, { title: "First half", dueDate: "2026-06-30", weight: 1 });
    await toggleSharedMilestone(numeric.people[0]!.id, ms.id, true);
    expect((await getSharedGoalDetail(numeric.owner.id, numeric.goal.id, TODAY)).milestonesDone).toBe(1);
  });

  it("serialises concurrent progress updates", async () => {
    const { owner, people, goal } = await goalWith(1);
    await Promise.all([recordSharedProgress(owner.id, goal.id, 100, "a"), recordSharedProgress(people[0]!.id, goal.id, 200, "b")]);
    const snaps = await db().select().from(s.progressSnapshots).where(eq(s.progressSnapshots.goalId, goal.id));
    expect(snaps).toHaveLength(3);
    const [g] = await db().select().from(s.goals).where(eq(s.goals.id, goal.id));
    expect([100, 200]).toContain(g!.currentValue);
  });
});

describe("database guards", () => {
  it("rejects task links to goals the task's person cannot access, even bypassing the services", async () => {
    const { owner, people, goal } = await goalWith(1);
    const stranger = await makeUser();
    await expect(db().insert(s.tasks).values({ userId: stranger.id, goalId: goal.id, title: "x" })).rejects.toThrow();
    await db().insert(s.tasks).values({ userId: people[0]!.id, goalId: goal.id, title: "ok" });
    await removeParticipant(owner.id, goal.id, people[0]!.id);
    await expect(db().insert(s.tasks).values({ userId: people[0]!.id, goalId: goal.id, title: "after removal" })).rejects.toThrow();
  });

  it("keeps shared goals at the top level", async () => {
    const { owner, goal } = await goalWith(0);
    const personal = await createTogetherGoal(owner.id, draft({ kind: "personal", title: "Mine" }));
    await expect(db().update(s.goals).set({ parentId: goal.id }).where(eq(s.goals.id, personal.goal.id))).rejects.toThrow();
    await expect(db().update(s.goals).set({ parentId: personal.goal.id }).where(eq(s.goals.id, goal.id))).rejects.toThrow();
  });

  it("lets row-level security show a shared goal to participants only", async () => {
    const { owner, people, goal } = await goalWith(1);
    const stranger = await makeUser();
    try {
      await db().execute(sql`do $$ begin create role goalflow_rls_probe nologin; exception when duplicate_object then null; end $$`);
      await db().execute(sql`grant select on goals, goal_participants, goal_invitations to goalflow_rls_probe`);
    } catch {
      return; // No permission to create roles here; covered by the service tests above.
    }
    const visible = async (userId: string) =>
      db().transaction(async (tx) => {
        await tx.execute(sql`set local role goalflow_rls_probe`);
        await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
        const rows = await tx.execute<{ id: string }>(sql`select id from goals where id = ${goal.id}`);
        return rows.rows.length;
      });
    expect(await visible(owner.id)).toBe(1);
    expect(await visible(people[0]!.id)).toBe(1);
    expect(await visible(stranger.id)).toBe(0);
    await removeParticipant(owner.id, goal.id, people[0]!.id);
    expect(await visible(people[0]!.id)).toBe(0);
    const count = await db()
      .select({ n: sql<number>`count(*)::int` })
      .from(s.goalParticipants)
      .where(and(eq(s.goalParticipants.goalId, goal.id), eq(s.goalParticipants.status, "removed")));
    expect(count[0]!.n).toBe(1);
  });
});
