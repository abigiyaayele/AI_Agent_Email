import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, ne, or, sql, type SQLWrapper } from "drizzle-orm";
import { COUPLE_PARTICIPANTS, MAX_PARTICIPANTS, type ParticipantRole } from "@/lib/constants";
import { expectedPct, paceStatus } from "@/lib/domain/pace";
import { computeTreeProgress, type ProgressResult } from "@/lib/domain/progress";
import { can, canRemove, daysLeft, INVITE_STATE_MESSAGE, inviteState, levelForRange, type Capability } from "@/lib/domain/shared-goals";
import { env } from "@/lib/env";
import type { SharedGoalSettings, SharedMilestoneInput, TogetherGoalInput } from "@/lib/validation/shared-goal";
import { rateLimit } from "@/server/auth/rate-limit";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { forgetActivity, notify } from "./collab-notify";
import { monthBounds } from "@/lib/domain/milestones";
import { emailProvider } from "@/server/notifications/email";
import { recordActivity, removeActivity } from "./activity-log";
import { audit } from "./audit";
import { snapshotGoal } from "./goals";

/**
 * Shared and couple goals. A shared goal is an ordinary `goals` row (its `user_id` is the owner)
 * plus `goal_participants`. Every function here takes the signed-in user's id and checks their
 * role through `requireGoalAccess`; callers who are not active participants get "Goal not found",
 * the same answer as for a goal that does not exist.
 */

export class SharedGoalError extends Error {
  constructor(
    message: string,
    public field?: string,
    public code: "not_found" | "forbidden" | "conflict" | "invalid" = "invalid",
  ) {
    super(message);
  }
}

const notFound = () => new SharedGoalError("Goal not found.", undefined, "not_found");
const INVITE_DAYS = 7;
/** Direct invitations one person may send per day (each email counts once). */
export const INVITES_PER_DAY = 30;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
export const inviteUrl = (token: string) => `${env().APP_URL.replace(/\/$/, "")}/invite/${encodeURIComponent(token)}`;

async function lockGoal(ex: Executor, goalId: string) {
  await ex.execute(sql`select 1 from goals where id = ${goalId} for update`);
}

/**
 * Load a shared goal for a participant and check that their role allows `capability`.
 * Pass `lock` inside a transaction to serialise changes to the goal and its people.
 */
export async function requireGoalAccess(ex: Executor, userId: string, goalId: string, capability: Capability, opts: { lock?: boolean } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(goalId)) throw notFound();
  if (opts.lock) await lockGoal(ex, goalId);
  const [row] = await ex
    .select({ goal: s.goals, role: s.goalParticipants.role })
    .from(s.goals)
    .innerJoin(
      s.goalParticipants,
      and(eq(s.goalParticipants.goalId, s.goals.id), eq(s.goalParticipants.userId, userId), eq(s.goalParticipants.status, "active")),
    )
    .where(and(eq(s.goals.id, goalId), ne(s.goals.kind, "personal")));
  if (!row) throw notFound();
  if (!can(row.role, capability)) throw new SharedGoalError("Your role in this goal doesn't allow that.", undefined, "forbidden");
  return row;
}

/** True when the person owns the goal or actively takes part in it (used for task links). */
export async function canUseGoal(ex: Executor, userId: string, goalId: string) {
  const [row] = await ex
    .select({ id: s.goals.id })
    .from(s.goals)
    .leftJoin(
      s.goalParticipants,
      and(eq(s.goalParticipants.goalId, s.goals.id), eq(s.goalParticipants.userId, userId), eq(s.goalParticipants.status, "active")),
    )
    .where(and(eq(s.goals.id, goalId), or(eq(s.goals.userId, userId), sql`${s.goalParticipants.id} is not null`)));
  return Boolean(row);
}

async function activeCount(ex: Executor, goalId: string) {
  const [r] = await ex
    .select({ n: sql<number>`count(*)::int` })
    .from(s.goalParticipants)
    .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.status, "active")));
  return r?.n ?? 0;
}

// ---------------------------------------------------------------- notifications

export type SentInvite = {
  email: string;
  inviteId: string;
  /** The account the invite was sent to, when the email already has one. */
  userId: string | null;
  url: string;
};

/** Tell invitees after the invites are saved: an inbox item for people with an account, an email when email is set up. */
async function deliverInvites(sent: SentInvite[], inviterName: string, goalTitle: string) {
  const mailer = emailProvider();
  for (const inv of sent) {
    try {
      if (inv.userId) {
        await notify(inv.userId, {
          event: "invites",
          fireKey: `invite:${inv.inviteId}`,
          title: `${inviterName} invited you to a goal`,
          body: `“${goalTitle}”. Open your invitations to join.`,
          url: "/together/invitations",
        });
      }
      if (mailer) {
        await mailer.send({
          to: inv.email,
          subject: `${inviterName} invited you to “${goalTitle}” on GoalFlow`,
          text: `Hi,\n\n${inviterName} would like you to work on a goal together on GoalFlow: “${goalTitle}”.\n\nOpen this link to see it and join (it works for ${INVITE_DAYS} days):\n\n${inv.url}\n\nIf you weren't expecting this, you can ignore this email.`,
        });
      }
    } catch (err) {
      console.error("[shared-goals] invite delivery failed", err);
    }
  }
}

// ---------------------------------------------------------------- create and convert

/**
 * Create a goal from the guided flow. Personal goals are ordinary goals; shared and couple goals
 * also get their owner as the first participant and any invitations. Everything is saved in one
 * transaction; invite messages go out after it commits.
 */
export async function createTogetherGoal(userId: string, input: TogetherGoalInput) {
  if (input.invites.length) await assertInviteBudget(userId, input.invites.length);
  const result = await db().transaction(async (tx) => {
    const [goal] = await tx
      .insert(s.goals)
      .values({
        userId,
        kind: input.kind,
        level: levelForRange(input.startDate, input.targetDate),
        title: input.title,
        description: input.description,
        purpose: input.purpose,
        successCriteria: input.successCriteria,
        category: input.category,
        icon: input.icon,
        color: input.color,
        visibility: input.visibility,
        startDate: input.startDate,
        targetDate: input.targetDate,
        metricType: input.metricType,
        unit: input.metricType === "numeric" ? input.unit : "",
        direction: input.direction,
        startValue: input.metricType === "numeric" ? input.startValue : 0,
        targetValue: input.metricType === "numeric" ? input.targetValue : null,
        currentValue: input.metricType === "numeric" ? input.startValue : 0,
        priority: "high",
      })
      .returning();
    if (input.kind !== "personal") {
      await tx.insert(s.goalParticipants).values({ goalId: goal!.id, userId, role: "owner" });
    }
    for (const [i, m] of input.milestones.entries()) {
      await tx.insert(s.goalMilestones).values({ userId, goalId: goal!.id, title: m.title, dueDate: m.dueDate, sortOrder: i });
    }
    await snapshotGoal(tx, userId, goal!.id, "auto", "Goal created");
    await audit(tx, userId, "goal", goal!.id, "goal.created", { title: goal!.title, kind: goal!.kind });
    const sent = input.invites.length ? await createDirectInvites(tx, userId, goal!, input.invites, "member") : { sent: [], skipped: [] };
    return { goal: goal!, ...sent };
  });
  if (result.sent.length) await deliverInvites(result.sent, await userName(userId), result.goal.title);
  return result;
}

/** Turn one of your own top-level personal goals into a shared or couple goal, ready for invitations. */
export async function shareGoal(userId: string, goalId: string, kind: "shared" | "couple") {
  return db().transaction(async (tx) => {
    await lockGoal(tx, goalId);
    const [g] = await tx.select().from(s.goals).where(and(eq(s.goals.id, goalId), eq(s.goals.userId, userId)));
    if (!g) throw notFound();
    if (g.kind !== "personal") return g;
    if (g.parentId) throw new SharedGoalError("Only a top-level goal can be shared. Share the goal at the top of this plan instead.");
    if (g.metricType === "children") throw new SharedGoalError("Goals measured by their child goals can't be shared. Change how progress is measured first.");
    const [child] = await tx.select({ id: s.goals.id }).from(s.goals).where(eq(s.goals.parentId, goalId)).limit(1);
    if (child) throw new SharedGoalError("This goal has child goals. Shared goals use milestones instead, so move or remove the child goals first.");
    const [updated] = await tx.update(s.goals).set({ kind, version: g.version + 1 }).where(eq(s.goals.id, goalId)).returning();
    await tx.insert(s.goalParticipants).values({ goalId, userId, role: "owner" }).onConflictDoNothing();
    await audit(tx, userId, "goal", goalId, "goal.shared", { kind });
    return updated!;
  });
}

async function userName(userId: string) {
  const [u] = await db().select({ name: s.users.name, email: s.users.email }).from(s.users).where(eq(s.users.id, userId));
  return u?.name || u?.email || "Someone";
}

// ---------------------------------------------------------------- settings

/** Save goal settings. Refuses if someone else saved since the form was opened (optimistic lock). */
export async function updateSharedGoal(userId: string, goalId: string, input: SharedGoalSettings) {
  return db().transaction(async (tx) => {
    const { goal } = await requireGoalAccess(tx, userId, goalId, "edit_settings");
    const completedAt = input.status === "completed" ? (goal.completedAt ?? new Date()) : null;
    const { version, ...fields } = input;
    const [g] = await tx
      .update(s.goals)
      .set({
        ...fields,
        level: levelForRange(input.startDate, input.targetDate),
        unit: input.metricType === "numeric" ? input.unit : "",
        targetValue: input.metricType === "numeric" ? input.targetValue : null,
        completedAt,
        version: sql`${s.goals.version} + 1`,
      })
      .where(and(eq(s.goals.id, goalId), eq(s.goals.version, version)))
      .returning();
    if (!g) throw new SharedGoalError("Someone else changed this goal while you were editing. Reload to see their changes, then try again.", undefined, "conflict");
    if (g.status === "completed" && goal.status !== "completed") {
      await recordActivity(tx, { goalId, actorId: userId, kind: "goal_completed", subjectId: goalId, payload: { title: g.title } });
    } else if (g.status !== "completed" && goal.status === "completed") {
      await removeActivity(tx, { subjectId: goalId, actorId: userId, kind: "goal_completed" });
    }
    await audit(tx, userId, "goal", goalId, "goal.updated", { shared: true });
    return g;
  });
}

export async function deleteSharedGoal(userId: string, goalId: string) {
  await db().transaction(async (tx) => {
    const { goal } = await requireGoalAccess(tx, userId, goalId, "delete", { lock: true });
    await tx.delete(s.goals).where(eq(s.goals.id, goalId));
    await audit(tx, userId, "goal", goalId, "goal.deleted", { title: goal.title, shared: true });
  });
}

/** Record the measured value of a shared goal (for example total saved). The goal row is locked so concurrent updates queue up. */
export async function recordSharedProgress(userId: string, goalId: string, value: number, note: string) {
  return db().transaction(async (tx) => {
    const { goal } = await requireGoalAccess(tx, userId, goalId, "record_progress", { lock: true });
    if (goal.metricType !== "numeric") throw new SharedGoalError("This goal's progress comes from its milestones or tasks, not a measured value.");
    const [g] = await tx.update(s.goals).set({ currentValue: value }).where(eq(s.goals.id, goalId)).returning();
    const snap = await snapshotGoal(tx, userId, goalId, "manual", note || null);
    await recordActivity(tx, {
      goalId,
      actorId: userId,
      kind: "progress_updated",
      payload: { from: goal.currentValue, to: value, unit: goal.unit, note: note || null, pct: snap?.progressPct ?? null },
    });
    await audit(tx, userId, "goal", goalId, "goal.progress", { from: goal.currentValue, to: value });
    return g!;
  });
}

// ---------------------------------------------------------------- milestones

/** Add a milestone or a monthly objective. An assignee must be someone active in the goal. */
export async function addSharedMilestone(userId: string, goalId: string, input: SharedMilestoneInput | { title: string; dueDate: string | null; weight: number }) {
  return db().transaction(async (tx) => {
    const { goal } = await requireGoalAccess(tx, userId, goalId, "manage_milestones");
    const full: SharedMilestoneInput = { kind: "milestone", month: null, assigneeId: null, targetValue: null, ...input };
    if (full.assigneeId) {
      const p = await participantRow(tx, goalId, full.assigneeId);
      if (!p || p.status !== "active") throw new SharedGoalError("Pick someone who's in this goal.", "assigneeId");
    }
    const period = full.kind === "objective" && full.month ? monthBounds(full.month) : null;
    const [m] = await tx
      .insert(s.goalMilestones)
      .values({
        goalId,
        userId: goal.userId,
        title: full.title,
        kind: full.kind,
        weight: full.weight,
        dueDate: period ? period.end : full.dueDate,
        periodStart: period?.start ?? null,
        periodEnd: period?.end ?? null,
        assigneeId: full.assigneeId,
        targetValue: full.targetValue,
      })
      .returning();
    return m!;
  });
}

async function milestoneGoal(ex: Executor, milestoneId: string) {
  const [m] = await ex.select().from(s.goalMilestones).where(eq(s.goalMilestones.id, milestoneId));
  if (!m) throw new SharedGoalError("Milestone not found.", undefined, "not_found");
  return m;
}

/**
 * Tick a milestone or objective off (or reopen it). Shared ones (no assignee) can be ticked by
 * anyone in the goal; one assigned to a person by that person, an owner or an admin.
 */
export async function toggleSharedMilestone(userId: string, milestoneId: string, done: boolean) {
  await db().transaction(async (tx) => {
    const m = await milestoneGoal(tx, milestoneId);
    const { role } = await requireGoalAccess(tx, userId, m.goalId, "record_progress", { lock: true });
    if (m.assigneeId && m.assigneeId !== userId && !can(role, "manage_milestones")) {
      throw new SharedGoalError(`This one belongs to ${await userName(m.assigneeId)}. They, an owner or an admin can tick it off.`, undefined, "forbidden");
    }
    const [before] = await tx.select({ completedAt: s.goalMilestones.completedAt }).from(s.goalMilestones).where(eq(s.goalMilestones.id, milestoneId));
    await tx
      .update(s.goalMilestones)
      .set({ completedAt: done ? (before?.completedAt ?? new Date()) : null, completedBy: done ? userId : null })
      .where(eq(s.goalMilestones.id, milestoneId));
    await snapshotGoal(tx, userId, m.goalId, "auto", `${done ? "Completed" : "Reopened"} ${m.kind === "objective" ? "objective" : "milestone"}: ${m.title}`);
    if (done && !before?.completedAt) {
      await recordActivity(tx, {
        goalId: m.goalId,
        actorId: userId,
        kind: "milestone_reached",
        subjectId: milestoneId,
        payload: { title: m.title, ...(m.kind === "objective" ? { objective: true } : {}) },
      });
    } else if (!done && before?.completedAt) {
      const gone = await tx
        .delete(s.goalActivities)
        .where(and(eq(s.goalActivities.subjectId, milestoneId), eq(s.goalActivities.kind, "milestone_reached")))
        .returning({ id: s.goalActivities.id });
      await forgetActivity(tx, gone.map((g) => g.id));
    }
  });
}

export async function deleteSharedMilestone(userId: string, milestoneId: string) {
  await db().transaction(async (tx) => {
    const m = await milestoneGoal(tx, milestoneId);
    await requireGoalAccess(tx, userId, m.goalId, "manage_milestones");
    await tx.delete(s.goalMilestones).where(eq(s.goalMilestones.id, milestoneId));
  });
}

// ---------------------------------------------------------------- invitations

async function assertInviteBudget(userId: string, count: number) {
  for (let i = 0; i < count; i++) {
    if (!(await rateLimit(`invite:${userId}`, INVITES_PER_DAY, 86400))) {
      throw new SharedGoalError(`You've sent the maximum of ${INVITES_PER_DAY} invitations for today. Try again tomorrow, or share an invite link.`);
    }
  }
}

async function pendingDirectCount(ex: Executor, goalId: string) {
  const [r] = await ex
    .select({ n: sql<number>`count(*)::int` })
    .from(s.goalInvitations)
    .where(and(eq(s.goalInvitations.goalId, goalId), eq(s.goalInvitations.kind, "direct"), eq(s.goalInvitations.status, "pending"), gt(s.goalInvitations.expiresAt, new Date())));
  return r?.n ?? 0;
}

/** Create one direct invitation per email (inside the caller's transaction, with the goal locked). */
async function createDirectInvites(tx: Executor, inviterId: string, goal: s.Goal, emails: string[], role: "admin" | "member") {
  const [inviter] = await tx.select({ email: s.users.email }).from(s.users).where(eq(s.users.id, inviterId));
  const sent: SentInvite[] = [];
  const skipped: { email: string; reason: string }[] = [];
  const limit = goal.kind === "couple" ? COUPLE_PARTICIPANTS : MAX_PARTICIPANTS;
  let room = limit - (await activeCount(tx, goal.id)) - (await pendingDirectCount(tx, goal.id));
  for (const raw of emails) {
    const email = raw.toLowerCase();
    if (email === inviter?.email.toLowerCase()) {
      skipped.push({ email, reason: "That's your own email." });
      continue;
    }
    const [user] = await tx.select({ id: s.users.id }).from(s.users).where(sql`lower(${s.users.email}) = ${email}`);
    if (user) {
      const [p] = await tx
        .select({ status: s.goalParticipants.status })
        .from(s.goalParticipants)
        .where(and(eq(s.goalParticipants.goalId, goal.id), eq(s.goalParticipants.userId, user.id)));
      if (p?.status === "active") {
        skipped.push({ email, reason: "Already part of this goal." });
        continue;
      }
    }
    // A new invite to the same person replaces any earlier one (fresh link, fresh expiry).
    const replaced = await tx
      .update(s.goalInvitations)
      .set({ status: "revoked", respondedAt: new Date() })
      .where(and(eq(s.goalInvitations.goalId, goal.id), eq(s.goalInvitations.inviteeEmail, email), eq(s.goalInvitations.status, "pending")))
      .returning({ id: s.goalInvitations.id, expiresAt: s.goalInvitations.expiresAt });
    room += replaced.filter((r) => r.expiresAt > new Date()).length;
    if (room <= 0) {
      skipped.push({
        email,
        reason: goal.kind === "couple" ? "A couples goal is for two people." : `A goal can have up to ${MAX_PARTICIPANTS} people.`,
      });
      continue;
    }
    const token = newToken();
    const [inv] = await tx
      .insert(s.goalInvitations)
      .values({
        goalId: goal.id,
        invitedBy: inviterId,
        kind: "direct",
        inviteeUserId: user?.id ?? null,
        inviteeEmail: email,
        role,
        tokenHash: hashToken(token),
        maxUses: 1,
        expiresAt: new Date(Date.now() + INVITE_DAYS * 86400_000),
      })
      .returning({ id: s.goalInvitations.id });
    room--;
    sent.push({ email, inviteId: inv!.id, userId: user?.id ?? null, url: inviteUrl(token) });
  }
  if (sent.length) await audit(tx, inviterId, "goal", goal.id, "goal.invited", { count: sent.length, role });
  return { sent, skipped };
}

/** Invite people by email. Only the owner can offer the admin role. */
export async function inviteParticipants(userId: string, goalId: string, emails: string[], role: "admin" | "member") {
  await assertInviteBudget(userId, emails.length);
  const res = await db().transaction(async (tx) => {
    const { goal, role: mine } = await requireGoalAccess(tx, userId, goalId, "invite", { lock: true });
    if (role === "admin" && mine !== "owner") throw new SharedGoalError("Only the owner can invite admins.", "role", "forbidden");
    return { goal, ...(await createDirectInvites(tx, userId, goal, emails, role)) };
  });
  if (res.sent.length) await deliverInvites(res.sent, await userName(userId), res.goal.title);
  return { sent: res.sent, skipped: res.skipped };
}

/** A shareable link anyone signed in can use to join as a member, until it expires or runs out of uses. */
export async function createInviteLink(userId: string, goalId: string, opts: { maxUses: number; days: number }) {
  return db().transaction(async (tx) => {
    const { goal } = await requireGoalAccess(tx, userId, goalId, "invite", { lock: true });
    const maxUses = goal.kind === "couple" ? 1 : opts.maxUses;
    if (goal.kind === "couple" && (await activeCount(tx, goalId)) >= COUPLE_PARTICIPANTS) {
      throw new SharedGoalError("This couples goal already has two people.");
    }
    const token = newToken();
    const expiresAt = new Date(Date.now() + opts.days * 86400_000);
    const [inv] = await tx
      .insert(s.goalInvitations)
      .values({ goalId, invitedBy: userId, kind: "link", role: "member", tokenHash: hashToken(token), maxUses, expiresAt })
      .returning({ id: s.goalInvitations.id });
    await audit(tx, userId, "goal", goalId, "goal.invite_link", { maxUses, days: opts.days });
    return { id: inv!.id, url: inviteUrl(token), expiresAt, maxUses };
  });
}

export async function revokeInvite(userId: string, inviteId: string) {
  await db().transaction(async (tx) => {
    const [inv] = await tx.select().from(s.goalInvitations).where(eq(s.goalInvitations.id, inviteId));
    if (!inv) throw new SharedGoalError("Invitation not found.", undefined, "not_found");
    await requireGoalAccess(tx, userId, inv.goalId, "invite");
    await tx
      .update(s.goalInvitations)
      .set({ status: "revoked", respondedAt: new Date() })
      .where(and(eq(s.goalInvitations.id, inviteId), eq(s.goalInvitations.status, "pending")));
    await audit(tx, userId, "goal", inv.goalId, "goal.invite_revoked", { inviteId });
  });
}

function inviteMatchesUser(inv: s.GoalInvitation, user: { id: string; email: string }) {
  return inv.inviteeUserId === user.id || (inv.inviteeEmail !== null && inv.inviteeEmail === user.email.toLowerCase());
}

/**
 * What the invite page shows. Reveals only the goal's name, look and size and who sent it, never the
 * invitee's email or the goal's contents.
 */
export async function getInvitePreview(token: string, viewer: { id: string; email: string }) {
  const [row] = await db()
    .select({ invite: s.goalInvitations, goal: s.goals, inviterName: s.users.name })
    .from(s.goalInvitations)
    .innerJoin(s.goals, eq(s.goals.id, s.goalInvitations.goalId))
    .innerJoin(s.users, eq(s.users.id, s.goalInvitations.invitedBy))
    .where(eq(s.goalInvitations.tokenHash, hashToken(token)));
  if (!row) return null;
  const { invite, goal } = row;
  const [me] = await db()
    .select({ status: s.goalParticipants.status })
    .from(s.goalParticipants)
    .where(and(eq(s.goalParticipants.goalId, goal.id), eq(s.goalParticipants.userId, viewer.id)));
  const state = inviteState(invite);
  return {
    goalId: goal.id,
    title: goal.title,
    kind: goal.kind,
    icon: goal.icon,
    color: goal.color,
    targetDate: goal.targetDate,
    inviterName: row.inviterName,
    role: invite.role,
    people: await activeCount(db(), goal.id),
    state,
    stateMessage: state === "valid" ? null : INVITE_STATE_MESSAGE[state],
    forSomeoneElse: invite.kind === "direct" && !inviteMatchesUser(invite, viewer),
    alreadyIn: me?.status === "active",
  };
}

/** Accept an invitation by its link token, or (for direct invites shown in the app) by its id. */
export async function acceptInvite(userId: string, ref: { token: string } | { inviteId: string }) {
  const res = await db().transaction(async (tx) => {
    const where = "token" in ref ? eq(s.goalInvitations.tokenHash, hashToken(ref.token)) : eq(s.goalInvitations.id, ref.inviteId);
    const [inv] = await tx.select().from(s.goalInvitations).where(where).for("update");
    const [user] = await tx.select({ id: s.users.id, email: s.users.email, name: s.users.name }).from(s.users).where(eq(s.users.id, userId));
    const notFoundInvite = new SharedGoalError("Invitation not found.", undefined, "not_found");
    if (!inv || !user) throw notFoundInvite;
    // In-app accept (by id) is only for direct invites addressed to this person.
    if ("inviteId" in ref && (inv.kind !== "direct" || !inviteMatchesUser(inv, user))) throw notFoundInvite;
    const state = inviteState(inv);
    if (state !== "valid") throw new SharedGoalError(INVITE_STATE_MESSAGE[state]);
    if (inv.kind === "direct" && !inviteMatchesUser(inv, user)) {
      throw new SharedGoalError("This invitation was sent to a different account. Sign in with the email it was sent to.", undefined, "forbidden");
    }
    await lockGoal(tx, inv.goalId);
    const [goal] = await tx.select().from(s.goals).where(eq(s.goals.id, inv.goalId));
    if (!goal || goal.kind === "personal") throw notFoundInvite;
    const [existing] = await tx
      .select()
      .from(s.goalParticipants)
      .where(and(eq(s.goalParticipants.goalId, goal.id), eq(s.goalParticipants.userId, userId)));
    const markUsed = async () =>
      tx
        .update(s.goalInvitations)
        .set(
          inv.kind === "direct"
            ? { status: "accepted", uses: inv.uses + 1, acceptedBy: userId, respondedAt: new Date() }
            : { uses: inv.uses + 1, acceptedBy: userId },
        )
        .where(eq(s.goalInvitations.id, inv.id));
    if (existing?.status === "active") {
      if (inv.kind === "direct") await markUsed();
      return { goalId: goal.id, joined: false, goal, user, inv };
    }
    if (existing?.status === "removed" && inv.kind === "link") {
      throw new SharedGoalError("You were removed from this goal, so this link can't add you back. Ask the owner for a personal invitation.", undefined, "forbidden");
    }
    const limit = goal.kind === "couple" ? COUPLE_PARTICIPANTS : MAX_PARTICIPANTS;
    if ((await activeCount(tx, goal.id)) >= limit) {
      throw new SharedGoalError(goal.kind === "couple" ? "This couples goal already has two people." : `This goal already has the maximum of ${MAX_PARTICIPANTS} people.`);
    }
    await tx
      .insert(s.goalParticipants)
      .values({ goalId: goal.id, userId, role: inv.role, invitedBy: inv.invitedBy })
      .onConflictDoUpdate({
        target: [s.goalParticipants.goalId, s.goalParticipants.userId],
        set: { role: inv.role, status: "active", leftAt: null, joinedAt: new Date(), invitedBy: inv.invitedBy },
      });
    await markUsed();
    await recordActivity(tx, { goalId: goal.id, actorId: userId, kind: "participant_joined", payload: { role: inv.role } });
    await audit(tx, userId, "goal", goal.id, "goal.joined", { inviteId: inv.id, role: inv.role });
    return { goalId: goal.id, joined: true, goal, user, inv };
  });
  if (res.joined) {
    await notify(res.inv.invitedBy, {
      event: "joined",
      fireKey: `invite:${res.inv.id}:accepted:${userId}`,
      title: `${res.user.name || res.user.email} joined your goal`,
      body: `“${res.goal.title}” now has a new teammate.`,
      url: `/together/${res.goalId}?tab=people`,
      goalId: res.goalId,
    });
  }
  return { goalId: res.goalId, joined: res.joined };
}

export async function declineInvite(userId: string, inviteId: string) {
  await db().transaction(async (tx) => {
    const [inv] = await tx.select().from(s.goalInvitations).where(eq(s.goalInvitations.id, inviteId)).for("update");
    const [user] = await tx.select({ id: s.users.id, email: s.users.email }).from(s.users).where(eq(s.users.id, userId));
    if (!inv || !user || inv.kind !== "direct" || !inviteMatchesUser(inv, user)) throw new SharedGoalError("Invitation not found.", undefined, "not_found");
    if (inv.status !== "pending") return;
    await tx.update(s.goalInvitations).set({ status: "declined", respondedAt: new Date() }).where(eq(s.goalInvitations.id, inviteId));
  });
}

/** Pending invitations addressed to this person (by account or by email), newest first. */
export async function listMyInvitations(userId: string) {
  // One round trip: the invitee's email and each goal's head count are subqueries, not separate reads.
  const myEmail = sql`(select lower(${s.users.email}) from ${s.users} where ${s.users.id} = ${userId})`;
  const rows = await db()
    .select({
      invite: s.goalInvitations,
      goal: s.goals,
      inviterName: s.users.name,
      people: sql<number>`(select count(*)::int from ${s.goalParticipants} where ${s.goalParticipants.goalId} = ${s.goals.id} and ${s.goalParticipants.status} = 'active')`,
    })
    .from(s.goalInvitations)
    .innerJoin(s.goals, eq(s.goals.id, s.goalInvitations.goalId))
    .innerJoin(s.users, eq(s.users.id, s.goalInvitations.invitedBy))
    .where(
      and(
        eq(s.goalInvitations.kind, "direct"),
        eq(s.goalInvitations.status, "pending"),
        gt(s.goalInvitations.expiresAt, new Date()),
        or(eq(s.goalInvitations.inviteeUserId, userId), sql`${s.goalInvitations.inviteeEmail} = ${myEmail}`),
      ),
    )
    .orderBy(desc(s.goalInvitations.createdAt));
  return rows.map((r) => ({
    id: r.invite.id,
    role: r.invite.role,
    expiresAt: r.invite.expiresAt,
    inviterName: r.inviterName,
    goal: { id: r.goal.id, title: r.goal.title, kind: r.goal.kind, icon: r.goal.icon, color: r.goal.color, targetDate: r.goal.targetDate, purpose: r.goal.purpose },
    people: r.people,
  }));
}

export async function pendingInvitationCount(userId: string) {
  return (await listMyInvitations(userId)).length;
}

// ---------------------------------------------------------------- people

async function participantRow(ex: Executor, goalId: string, userId: string) {
  const [p] = await ex
    .select()
    .from(s.goalParticipants)
    .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.userId, userId), eq(s.goalParticipants.status, "active")));
  return p;
}

export async function changeRole(actorId: string, goalId: string, targetUserId: string, role: "admin" | "member") {
  await db().transaction(async (tx) => {
    await requireGoalAccess(tx, actorId, goalId, "change_roles", { lock: true });
    const target = await participantRow(tx, goalId, targetUserId);
    if (!target) throw new SharedGoalError("That person isn't part of this goal.", undefined, "not_found");
    if (target.role === "owner") throw new SharedGoalError("To hand over the goal, use Transfer ownership.");
    await tx.update(s.goalParticipants).set({ role }).where(eq(s.goalParticipants.id, target.id));
    await audit(tx, actorId, "goal", goalId, "goal.role_changed", { userId: targetUserId, role });
  });
}

/** Remove someone. Their finished tasks and recorded progress stay, attributed to them. */
export async function removeParticipant(actorId: string, goalId: string, targetUserId: string) {
  await db().transaction(async (tx) => {
    const { role } = await requireGoalAccess(tx, actorId, goalId, "manage_people", { lock: true });
    if (targetUserId === actorId) throw new SharedGoalError("To step away from a goal, use Leave goal.");
    const target = await participantRow(tx, goalId, targetUserId);
    if (!target) throw new SharedGoalError("That person isn't part of this goal.", undefined, "not_found");
    if (!canRemove(role, target.role)) throw new SharedGoalError("Your role in this goal doesn't allow removing this person.", undefined, "forbidden");
    await tx.update(s.goalParticipants).set({ status: "removed", leftAt: new Date() }).where(eq(s.goalParticipants.id, target.id));
    await recordActivity(tx, { goalId, actorId: targetUserId, kind: "participant_left", payload: { removed: true } });
    await audit(tx, actorId, "goal", goalId, "goal.participant_removed", { userId: targetUserId });
  });
}

export async function leaveGoal(userId: string, goalId: string) {
  await db().transaction(async (tx) => {
    const { role } = await requireGoalAccess(tx, userId, goalId, "view", { lock: true });
    if (role === "owner") {
      const others = (await activeCount(tx, goalId)) - 1;
      throw new SharedGoalError(
        others > 0 ? "You own this goal. Transfer ownership to someone else before leaving." : "You're the only one in this goal. Delete it instead of leaving.",
      );
    }
    await tx
      .update(s.goalParticipants)
      .set({ status: "left", leftAt: new Date() })
      .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.userId, userId)));
    await recordActivity(tx, { goalId, actorId: userId, kind: "participant_left", payload: {} });
    await audit(tx, userId, "goal", goalId, "goal.left");
  });
}

/** Hand the goal to another participant. The previous owner stays on as an admin. */
export async function transferOwnership(ownerId: string, goalId: string, targetUserId: string, ex?: Executor) {
  const run = async (tx: Executor) => {
    await requireGoalAccess(tx, ownerId, goalId, "transfer", { lock: true });
    await moveOwnership(tx, goalId, ownerId, targetUserId);
    await audit(tx, ownerId, "goal", goalId, "goal.transferred", { to: targetUserId });
  };
  if (ex) return run(ex);
  return db().transaction(run);
}

async function moveOwnership(tx: Executor, goalId: string, fromUserId: string, toUserId: string) {
  if (fromUserId === toUserId) throw new SharedGoalError("You already own this goal.");
  const target = await participantRow(tx, goalId, toUserId);
  if (!target) throw new SharedGoalError("That person isn't part of this goal.", undefined, "not_found");
  await tx
    .update(s.goalParticipants)
    .set({ role: "admin" })
    .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.userId, fromUserId)));
  await tx.update(s.goalParticipants).set({ role: "owner" }).where(eq(s.goalParticipants.id, target.id));
  await tx
    .update(s.goals)
    .set({ userId: toUserId, version: sql`${s.goals.version} + 1` })
    .where(eq(s.goals.id, goalId));
  await tx.update(s.goalMilestones).set({ userId: toUserId }).where(eq(s.goalMilestones.goalId, goalId));
}

/**
 * Before an account is deleted: every shared goal it owns passes to the longest-standing admin
 * (then member), so the goal survives for everyone else. Goals with nobody else left are deleted
 * with the account.
 */
export async function handOverSharedGoals(tx: Executor, userId: string) {
  const owned = await tx
    .select({ goalId: s.goalParticipants.goalId })
    .from(s.goalParticipants)
    .where(and(eq(s.goalParticipants.userId, userId), eq(s.goalParticipants.role, "owner"), eq(s.goalParticipants.status, "active")));
  for (const { goalId } of owned) {
    await lockGoal(tx, goalId);
    const [next] = await tx
      .select({ userId: s.goalParticipants.userId })
      .from(s.goalParticipants)
      .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.status, "active"), ne(s.goalParticipants.userId, userId)))
      .orderBy(sql`case ${s.goalParticipants.role} when 'admin' then 0 else 1 end`, asc(s.goalParticipants.joinedAt))
      .limit(1);
    if (!next) continue;
    await moveOwnership(tx, goalId, userId, next.userId);
    // Progress history recorded by the leaving account stays with the goal.
    await tx.update(s.progressSnapshots).set({ userId: next.userId }).where(and(eq(s.progressSnapshots.goalId, goalId), eq(s.progressSnapshots.userId, userId)));
    await audit(tx, next.userId, "goal", goalId, "goal.inherited", { from: "deleted account" });
  }
}

/** People you already share an active goal with, filtered by name or email (no browsing of all users). */
export async function searchConnections(userId: string, q: string) {
  const mine = db()
    .select({ goalId: s.goalParticipants.goalId })
    .from(s.goalParticipants)
    .where(and(eq(s.goalParticipants.userId, userId), eq(s.goalParticipants.status, "active")));
  const term = `%${q.trim().toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  return db()
    .selectDistinct({ id: s.users.id, name: s.users.name, email: s.users.email })
    .from(s.goalParticipants)
    .innerJoin(s.users, eq(s.users.id, s.goalParticipants.userId))
    .where(
      and(
        inArray(s.goalParticipants.goalId, mine),
        eq(s.goalParticipants.status, "active"),
        ne(s.goalParticipants.userId, userId),
        q.trim() ? or(sql`lower(${s.users.name}) like ${term}`, sql`lower(${s.users.email}) like ${term}`) : undefined,
      ),
    )
    .orderBy(asc(s.users.name))
    .limit(10);
}

// ---------------------------------------------------------------- read models

export type PersonSummary = {
  userId: string;
  name: string;
  email: string;
  role: ParticipantRole;
  joinedAt: Date;
  open: number;
  done: number;
  overdue: number;
};

export type SharedGoalCard = {
  goal: s.Goal;
  role: ParticipantRole;
  progress: ProgressResult;
  expected: number;
  pace: ReturnType<typeof paceStatus>;
  daysLeft: number;
  people: PersonSummary[];
  nextMilestone: { title: string; dueDate: string | null } | null;
  milestonesDone: number;
  milestonesTotal: number;
};

type TaskRow = Pick<s.Task, "id" | "goalId" | "userId" | "status" | "estimatedMinutes" | "actualMinutes" | "dueAt" | "completedAt" | "completedBy">;

function buildCards(
  rows: { goal: s.Goal; role: ParticipantRole }[],
  people: { goalId: string; userId: string; name: string; email: string; role: ParticipantRole; joinedAt: Date }[],
  milestones: s.Milestone[],
  tasks: TaskRow[],
  today: string,
  now: Date,
): SharedGoalCard[] {
  const progress = computeTreeProgress(
    rows.map((r) => r.goal),
    milestones,
    tasks,
  );
  return rows.map(({ goal, role }) => {
    const p = progress.get(goal.id)!;
    const goalTasks = tasks.filter((t) => t.goalId === goal.id);
    const ms = milestones.filter((m) => m.goalId === goal.id);
    const next = ms.filter((m) => !m.completedAt).sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") || a.sortOrder - b.sortOrder)[0];
    return {
      goal,
      role,
      progress: p,
      expected: expectedPct(goal.startDate, goal.targetDate, today),
      pace: goal.status === "completed" ? "complete" : paceStatus(p.pct, goal.startDate, goal.targetDate, today),
      daysLeft: daysLeft(goal.targetDate, today),
      people: people
        .filter((x) => x.goalId === goal.id)
        .map((x) => {
          // A joint task someone else finished for everyone isn't this person's work.
          const mine = goalTasks.filter((t) => t.userId === x.userId && (!t.completedBy || t.completedBy === x.userId));
          return {
            userId: x.userId,
            name: x.name,
            email: x.email,
            role: x.role,
            joinedAt: x.joinedAt,
            open: mine.filter((t) => t.status !== "done").length,
            done: mine.filter((t) => t.status === "done").length,
            overdue: mine.filter((t) => t.status !== "done" && t.dueAt && t.dueAt < now).length,
          };
        })
        .sort((a, b) => (a.role === "owner" ? -1 : b.role === "owner" ? 1 : a.joinedAt.getTime() - b.joinedAt.getTime())),
      nextMilestone: next ? { title: next.title, dueDate: next.dueDate } : null,
      milestonesDone: ms.filter((m) => m.completedAt).length,
      milestonesTotal: ms.length,
    };
  });
}

/** `goalIds` can be a list or a subquery of ids, so callers can load these alongside the goals themselves. */
async function loadGoalBits(goalIds: string[] | SQLWrapper) {
  if (Array.isArray(goalIds) && !goalIds.length) return { people: [], milestones: [], tasks: [] as TaskRow[] };
  const [people, milestones, tasks] = await Promise.all([
    db()
      .select({
        goalId: s.goalParticipants.goalId,
        userId: s.goalParticipants.userId,
        name: s.users.name,
        email: s.users.email,
        role: s.goalParticipants.role,
        joinedAt: s.goalParticipants.joinedAt,
      })
      .from(s.goalParticipants)
      .innerJoin(s.users, eq(s.users.id, s.goalParticipants.userId))
      .where(and(inArray(s.goalParticipants.goalId, goalIds), eq(s.goalParticipants.status, "active"))),
    db().select().from(s.goalMilestones).where(inArray(s.goalMilestones.goalId, goalIds)).orderBy(asc(s.goalMilestones.sortOrder), asc(s.goalMilestones.dueDate)),
    db()
      .select({
        id: s.tasks.id,
        goalId: s.tasks.goalId,
        userId: s.tasks.userId,
        status: s.tasks.status,
        estimatedMinutes: s.tasks.estimatedMinutes,
        actualMinutes: s.tasks.actualMinutes,
        dueAt: s.tasks.dueAt,
        completedAt: s.tasks.completedAt,
        completedBy: s.tasks.completedBy,
      })
      .from(s.tasks)
      .where(inArray(s.tasks.goalId, goalIds)),
  ]);
  return { people, milestones, tasks };
}

/** Every shared and couple goal this person actively takes part in, with progress and people. */
export async function listSharedGoals(userId: string, today: string, now = new Date()): Promise<SharedGoalCard[]> {
  const mine = and(eq(s.goalParticipants.userId, userId), eq(s.goalParticipants.status, "active"), ne(s.goals.kind, "personal"));
  // The goals and everything on their cards load at the same time: the second query finds the
  // same goals through a subquery instead of waiting for the first.
  const [rows, bits] = await Promise.all([
    db()
      .select({ goal: s.goals, role: s.goalParticipants.role })
      .from(s.goalParticipants)
      .innerJoin(s.goals, eq(s.goals.id, s.goalParticipants.goalId))
      .where(mine)
      .orderBy(asc(s.goals.targetDate)),
    loadGoalBits(db().select({ id: s.goalParticipants.goalId }).from(s.goalParticipants).innerJoin(s.goals, eq(s.goals.id, s.goalParticipants.goalId)).where(mine)),
  ]);
  return buildCards(rows, bits.people, bits.milestones, bits.tasks, today, now);
}

/** Everything the goal page needs, already filtered by the viewer's role and the goal's visibility. */
export async function getSharedGoalDetail(userId: string, goalId: string, today: string, now = new Date()) {
  const { goal, role } = await requireGoalAccess(db(), userId, goalId, "view");
  const bits = await loadGoalBits([goalId]);
  const [card] = buildCards([{ goal, role }], bits.people, bits.milestones, bits.tasks, today, now);
  const showAllTasks = goal.visibility === "everyone" || role !== "member";
  const [taskRows, snapshots, invites, mine] = await Promise.all([
    db()
      .select({ task: s.tasks, ownerName: s.users.name })
      .from(s.tasks)
      .innerJoin(s.users, eq(s.users.id, s.tasks.userId))
      .where(and(eq(s.tasks.goalId, goalId), showAllTasks ? undefined : eq(s.tasks.userId, userId)))
      .orderBy(sql`${s.tasks.status} = 'done'`, sql`coalesce(${s.tasks.scheduledStart}, ${s.tasks.dueAt}) asc nulls last`, asc(s.tasks.createdAt))
      .limit(300),
    db()
      .select({ snapshot: s.progressSnapshots, byName: s.users.name })
      .from(s.progressSnapshots)
      .leftJoin(s.users, eq(s.users.id, s.progressSnapshots.userId))
      .where(eq(s.progressSnapshots.goalId, goalId))
      .orderBy(asc(s.progressSnapshots.capturedAt)),
    can(role, "invite")
      ? db()
          .select({ invite: s.goalInvitations, inviterName: s.users.name })
          .from(s.goalInvitations)
          .innerJoin(s.users, eq(s.users.id, s.goalInvitations.invitedBy))
          .where(and(eq(s.goalInvitations.goalId, goalId), eq(s.goalInvitations.status, "pending"), gt(s.goalInvitations.expiresAt, now)))
          .orderBy(desc(s.goalInvitations.createdAt))
      : Promise.resolve([]),
    participantRow(db(), goalId, userId),
  ]);
  return {
    ...card!,
    milestones: bits.milestones,
    tasks: taskRows.map((r) => ({
      id: r.task.id,
      title: r.task.title,
      status: r.task.status,
      priority: r.task.priority,
      dueAt: r.task.dueAt,
      scheduledStart: r.task.scheduledStart,
      completedAt: r.task.completedAt,
      userId: r.task.userId,
      ownerName: r.ownerName,
      mine: r.task.userId === userId,
    })),
    tasksHidden: !showAllTasks,
    muted: mine?.muted ?? false,
    snapshots: snapshots.map((x) => ({ ...x.snapshot, byName: x.byName })),
    invites: invites.map((x) => ({
      id: x.invite.id,
      kind: x.invite.kind,
      email: x.invite.inviteeEmail,
      role: x.invite.role,
      uses: x.invite.uses,
      maxUses: x.invite.maxUses,
      expiresAt: x.invite.expiresAt,
      inviterName: x.inviterName,
    })),
  };
}
export type SharedGoalDetail = Awaited<ReturnType<typeof getSharedGoalDetail>>;
