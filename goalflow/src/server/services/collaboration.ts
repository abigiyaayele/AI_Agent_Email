import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { COMMENT_MAX, type ActivityKind, type ParticipantRole, type ReactionEmoji } from "@/lib/constants";
import { activeStreak } from "@/lib/domain/activity";
import { dayBounds, instantToLocal } from "@/lib/domain/periods";
import { can, completionPct, weekOf } from "@/lib/domain/shared-goals";
import { rateLimit } from "@/server/auth/rate-limit";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { audit } from "./audit";
import { notify } from "./collab-notify";
import { listSharedGoals, requireGoalAccess, SharedGoalError, type SharedGoalCard } from "./shared-goals";

/**
 * Collaboration in shared goals: the activity feed with comments, cheers and reactions, each
 * person's contributions, and the couples space. Reads go through `requireGoalAccess`, so only
 * active participants see any of it. The feed's events are written by `activity-log.ts`.
 */

export const COMMENTS_PER_HOUR = 60;
const FEED_PAGE = 25;

type Person = { id: string; name: string };

export type FeedComment = { id: string; author: Person; body: string; isCheer: boolean; createdAt: Date; canDelete: boolean };
export type FeedReaction = { emoji: ReactionEmoji; count: number; mine: boolean; names: string[] };
export type FeedEntry =
  | {
      type: "activity";
      id: string;
      at: Date;
      kind: ActivityKind;
      actor: Person | null;
      payload: Record<string, unknown>;
      reactions: FeedReaction[];
      comments: FeedComment[];
    }
  | { type: "post"; id: string; at: Date; author: Person; body: string; isCheer: boolean; canDelete: boolean };

/** When task names are private, members see "finished a task" for other people's tasks. */
function visiblePayload(kind: ActivityKind, payload: Record<string, unknown>, hide: boolean) {
  if (!hide || (kind !== "task_completed" && kind !== "task_added")) return payload;
  const { title: _title, ...rest } = payload;
  return rest;
}

async function namesFor(ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await db().select({ id: s.users.id, name: s.users.name, email: s.users.email }).from(s.users).where(inArray(s.users.id, ids));
  return new Map(rows.map((r) => [r.id, r.name || r.email]));
}

async function decorate(viewerId: string, role: ParticipantRole, activities: s.GoalActivity[], hideTitles: (a: s.GoalActivity) => boolean) {
  const ids = activities.map((a) => a.id);
  const [reactions, comments] = ids.length
    ? await Promise.all([
        db().select().from(s.goalReactions).where(inArray(s.goalReactions.activityId, ids)).orderBy(asc(s.goalReactions.createdAt)),
        db().select().from(s.goalComments).where(inArray(s.goalComments.activityId, ids)).orderBy(asc(s.goalComments.createdAt)),
      ])
    : [[], []];
  const names = await namesFor([...new Set([...activities.map((a) => a.actorId), ...reactions.map((r) => r.userId), ...comments.map((c) => c.authorId)].filter((x): x is string => Boolean(x)))]);
  const moderator = can(role, "manage_people");
  return activities.map((a): FeedEntry => {
    const mine = reactions.filter((r) => r.activityId === a.id);
    const grouped = new Map<ReactionEmoji, FeedReaction>();
    for (const r of mine) {
      const g = grouped.get(r.emoji) ?? { emoji: r.emoji, count: 0, mine: false, names: [] };
      g.count++;
      g.mine ||= r.userId === viewerId;
      g.names.push(r.userId === viewerId ? "You" : (names.get(r.userId) ?? "Someone"));
      grouped.set(r.emoji, g);
    }
    return {
      type: "activity",
      id: a.id,
      at: a.createdAt,
      kind: a.kind,
      actor: a.actorId ? { id: a.actorId, name: names.get(a.actorId) ?? "Someone" } : null,
      payload: visiblePayload(a.kind, a.payload, hideTitles(a) && a.actorId !== viewerId),
      reactions: [...grouped.values()],
      comments: comments
        .filter((c) => c.activityId === a.id)
        .map((c) => ({
          id: c.id,
          author: { id: c.authorId, name: names.get(c.authorId) ?? "Someone" },
          body: c.body,
          isCheer: c.isCheer,
          createdAt: c.createdAt,
          canDelete: c.authorId === viewerId || moderator,
        })),
    };
  });
}

/** A page of the goal's feed, newest first. Pass the last entry's time as `before` for the next page. */
export async function getFeed(viewerId: string, goalId: string, opts: { before?: Date; limit?: number } = {}) {
  const { goal, role } = await requireGoalAccess(db(), viewerId, goalId, "view");
  const limit = Math.min(opts.limit ?? FEED_PAGE, 100);
  const hideTitles = goal.visibility === "summary" && role === "member";
  const [activities, posts] = await Promise.all([
    db()
      .select()
      .from(s.goalActivities)
      .where(and(eq(s.goalActivities.goalId, goalId), opts.before ? lt(s.goalActivities.createdAt, opts.before) : undefined))
      .orderBy(desc(s.goalActivities.createdAt))
      .limit(limit + 1),
    db()
      .select({ c: s.goalComments, name: s.users.name, email: s.users.email })
      .from(s.goalComments)
      .innerJoin(s.users, eq(s.users.id, s.goalComments.authorId))
      .where(and(eq(s.goalComments.goalId, goalId), isNull(s.goalComments.activityId), opts.before ? lt(s.goalComments.createdAt, opts.before) : undefined))
      .orderBy(desc(s.goalComments.createdAt))
      .limit(limit + 1),
  ]);
  type Item = { at: Date; a: s.GoalActivity; p?: undefined } | { at: Date; a?: undefined; p: (typeof posts)[number] };
  const merged: Item[] = [...activities.map((a): Item => ({ at: a.createdAt, a })), ...posts.map((p): Item => ({ at: p.c.createdAt, p }))]
    .sort((x, y) => y.at.getTime() - x.at.getTime())
    .slice(0, limit + 1);
  const hasMore = merged.length > limit;
  const page = merged.slice(0, limit);
  const decorated = new Map((await decorate(viewerId, role, page.flatMap((m) => (m.a ? [m.a] : [])), () => hideTitles)).map((e) => [e.id, e]));
  const moderator = can(role, "manage_people");
  const entries: FeedEntry[] = page.map((m) =>
    m.a
      ? decorated.get(m.a.id)!
      : {
          type: "post",
          id: m.p.c.id,
          at: m.p.c.createdAt,
          author: { id: m.p.c.authorId, name: m.p.name || m.p.email },
          body: m.p.c.body,
          isCheer: m.p.c.isCheer,
          canDelete: m.p.c.authorId === viewerId || moderator,
        },
  );
  return { goal, role, entries, nextBefore: hasMore ? page[page.length - 1]!.at : null };
}

// ---------------------------------------------------------------- comments and reactions

/**
 * Comment on an event, or post to the goal's feed (a cheer is a short post with a bit more fanfare).
 * Comments tell the person whose event it was; posts tell everyone else in the goal.
 */
export async function postComment(userId: string, goalId: string, input: { body: string; activityId: string | null; isCheer: boolean }) {
  const body = input.body.trim();
  if (!body) throw new SharedGoalError("Write something first.", "body");
  if (body.length > COMMENT_MAX) throw new SharedGoalError(`Keep it under ${COMMENT_MAX} characters.`, "body");
  const res = await db().transaction(async (tx) => {
    const { goal } = await requireGoalAccess(tx, userId, goalId, "view");
    let activity: s.GoalActivity | undefined;
    if (input.activityId) {
      [activity] = await tx
        .select()
        .from(s.goalActivities)
        .where(and(eq(s.goalActivities.id, input.activityId), eq(s.goalActivities.goalId, goalId)));
      if (!activity) throw new SharedGoalError("That update is no longer there.", undefined, "not_found");
    }
    if (!(await rateLimit(`comment:${userId}`, COMMENTS_PER_HOUR, 3600))) {
      throw new SharedGoalError("You're posting very quickly. Take a short break and try again.");
    }
    const [c] = await tx
      .insert(s.goalComments)
      .values({ goalId, activityId: activity?.id ?? null, authorId: userId, body, isCheer: input.isCheer && !activity })
      .returning();
    const [me] = await tx.select({ name: s.users.name, email: s.users.email }).from(s.users).where(eq(s.users.id, userId));
    const others = activity
      ? activity.actorId && activity.actorId !== userId
        ? [activity.actorId]
        : []
      : (
          await tx
            .select({ userId: s.goalParticipants.userId })
            .from(s.goalParticipants)
            .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.status, "active"), ne(s.goalParticipants.userId, userId)))
        ).map((p) => p.userId);
    await audit(tx, userId, "goal", goalId, "goal.comment", { commentId: c!.id, activityId: activity?.id ?? null, cheer: c!.isCheer });
    return { comment: c!, goal, others, name: me?.name || me?.email || "Someone" };
  });
  const preview = body.length > 120 ? `${body.slice(0, 117)}…` : body;
  const title = input.activityId ? `${res.name} commented on your update` : res.comment.isCheer ? `${res.name} sent a cheer 🎉` : `${res.name} posted in “${res.goal.title}”`;
  for (const to of res.others.slice(0, 50)) {
    await notify(to, { event: "comments", fireKey: `comment:${res.comment.id}:${to}`, title, body: preview, url: `/together/${goalId}?tab=activity`, goalId }).catch((err) => console.error("[collaboration] notify failed", err));
  }
  return res.comment;
}

/** Delete a comment: your own, or anyone's if you're an owner or admin. */
export async function deleteComment(userId: string, commentId: string) {
  await db().transaction(async (tx) => {
    const [c] = await tx.select().from(s.goalComments).where(eq(s.goalComments.id, commentId));
    if (!c) throw new SharedGoalError("That comment is already gone.", undefined, "not_found");
    const { role } = await requireGoalAccess(tx, userId, c.goalId, "view");
    if (c.authorId !== userId && !can(role, "manage_people")) throw new SharedGoalError("You can only delete your own comments.", undefined, "forbidden");
    await tx.delete(s.goalComments).where(eq(s.goalComments.id, commentId));
    await audit(tx, userId, "goal", c.goalId, "goal.comment_deleted", { commentId, author: c.authorId });
  });
}

/** Add a reaction, or take it back if you'd already given that one. Returns whether it's on now. */
export async function toggleReaction(userId: string, activityId: string, emoji: ReactionEmoji) {
  const res = await db().transaction(async (tx) => {
    const [a] = await tx.select().from(s.goalActivities).where(eq(s.goalActivities.id, activityId));
    if (!a) throw new SharedGoalError("That update is no longer there.", undefined, "not_found");
    await requireGoalAccess(tx, userId, a.goalId, "view");
    const key = and(eq(s.goalReactions.activityId, activityId), eq(s.goalReactions.userId, userId), eq(s.goalReactions.emoji, emoji));
    const removed = await tx.delete(s.goalReactions).where(key).returning();
    if (removed.length) return { on: false, a };
    await tx.insert(s.goalReactions).values({ activityId, userId, emoji }).onConflictDoNothing();
    const [me] = await tx.select({ name: s.users.name, email: s.users.email }).from(s.users).where(eq(s.users.id, userId));
    return { on: true, a, name: me?.name || me?.email || "Someone" };
  });
  if (res.on && res.a.actorId && res.a.actorId !== userId) {
    // One note per person and emoji, however often it's toggled.
    await notify(res.a.actorId, {
      event: "reactions",
      fireKey: `reaction:${activityId}:${userId}:${emoji}`,
      title: `${res.name} reacted ${emoji}`,
      body: "to your update in a shared goal.",
      url: `/together/${res.a.goalId}?tab=activity`,
      goalId: res.a.goalId,
    }).catch((err) =>
      console.error("[collaboration] notify failed", err),
    );
  }
  return res.on;
}

// ---------------------------------------------------------------- contributions

export type Contribution = {
  userId: string;
  name: string;
  email: string;
  role: ParticipantRole;
  tasksDone: number;
  tasksThisWeek: number;
  share: number;
  milestones: number;
  progressUpdates: number;
  /** Sum of what this person added to a measured goal (corrections count as negative). */
  valueAdded: number;
  cheers: number;
  comments: number;
  streak: number;
  lastActive: Date | null;
};

/**
 * Who did what in a goal: finished tasks (a joint "one of us" task counts for whoever did it),
 * milestones, progress updates, encouragement and streaks, plus finished tasks per week for a chart.
 */
export async function getContributions(viewerId: string, goalId: string, opts: { today: string; tz: string; weekStartsOn: number; weeks?: number }) {
  const { goal } = await requireGoalAccess(db(), viewerId, goalId, "view");
  const weeksBack = opts.weeks ?? 8;
  const people = await db()
    .select({ userId: s.goalParticipants.userId, name: s.users.name, email: s.users.email, role: s.goalParticipants.role, joinedAt: s.goalParticipants.joinedAt })
    .from(s.goalParticipants)
    .innerJoin(s.users, eq(s.users.id, s.goalParticipants.userId))
    .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.status, "active")))
    .orderBy(asc(s.goalParticipants.joinedAt));
  const [done, activities, comments] = await Promise.all([
    db()
      .select({ userId: s.tasks.userId, completedBy: s.tasks.completedBy, completedAt: s.tasks.completedAt })
      .from(s.tasks)
      .where(and(eq(s.tasks.goalId, goalId), eq(s.tasks.status, "done"))),
    db()
      .select({ actorId: s.goalActivities.actorId, kind: s.goalActivities.kind, payload: s.goalActivities.payload, createdAt: s.goalActivities.createdAt })
      .from(s.goalActivities)
      .where(and(eq(s.goalActivities.goalId, goalId), inArray(s.goalActivities.kind, ["milestone_reached", "progress_updated"]))),
    db()
      .select({ authorId: s.goalComments.authorId, isCheer: s.goalComments.isCheer, createdAt: s.goalComments.createdAt })
      .from(s.goalComments)
      .where(eq(s.goalComments.goalId, goalId)),
  ]);
  // Credit each finished task to the person who did it, once.
  const credited = done.filter((t) => !t.completedBy || t.completedBy === t.userId).map((t) => ({ userId: t.userId, at: t.completedAt }));
  const week = weekOf(opts.today, opts.weekStartsOn);
  const weekStart = dayBounds(week[0]!, opts.tz).start;
  const total = credited.length;

  const contributions: Contribution[] = people.map((p) => {
    const mine = credited.filter((c) => c.userId === p.userId);
    const acts = activities.filter((a) => a.actorId === p.userId);
    const progress = acts.filter((a) => a.kind === "progress_updated");
    const said = comments.filter((c) => c.authorId === p.userId);
    const times = [...mine.map((m) => m.at), ...acts.map((a) => a.createdAt), ...said.map((c) => c.createdAt)].filter((d): d is Date => Boolean(d));
    return {
      userId: p.userId,
      name: p.name,
      email: p.email,
      role: p.role,
      tasksDone: mine.length,
      tasksThisWeek: mine.filter((m) => m.at && m.at >= weekStart).length,
      share: completionPct(mine.length, total) ?? 0,
      milestones: acts.filter((a) => a.kind === "milestone_reached").length,
      progressUpdates: progress.length,
      valueAdded: progress.reduce((sum, a) => {
        const from = Number(a.payload.from);
        const to = Number(a.payload.to);
        return Number.isFinite(from) && Number.isFinite(to) ? sum + (to - from) : sum;
      }, 0),
      cheers: said.filter((c) => c.isCheer).length,
      comments: said.filter((c) => !c.isCheer).length,
      streak: activeStreak(
        mine.flatMap((m) => (m.at ? [instantToLocal(m.at, opts.tz).date] : [])),
        opts.today,
      ),
      lastActive: times.length ? new Date(Math.max(...times.map((t) => t.getTime()))) : null,
    };
  });

  // Finished tasks per week, oldest first, one key per person.
  const weeks = Array.from({ length: weeksBack }, (_, i) => {
    const start = DateTime.fromISO(week[0]!).minus({ weeks: weeksBack - 1 - i });
    const from = dayBounds(start.toISODate()!, opts.tz).start;
    const to = dayBounds(start.plus({ days: 6 }).toISODate()!, opts.tz).end;
    const row: Record<string, string | number> = { week: start.toFormat("d LLL") };
    for (const p of people) row[p.userId] = credited.filter((c) => c.userId === p.userId && c.at && c.at >= from && c.at < to).length;
    return row;
  });

  return { goal, contributions, weeks, totalDone: total, unit: goal.unit, measured: goal.metricType === "numeric" };
}

// ---------------------------------------------------------------- couples space

export type CoupleDay = { userId: string; name: string; email: string; today: { title: string | null; done: boolean; goalTitle: string }[]; weekDone: number; weekTotal: number; weekPct: number | null };

/**
 * The couples page: you and your partner side by side across the couple goals you share. Your
 * partner is the other person in your couple goals (GoalFlow keeps one partner per person; if
 * several people appear, the one you share the most recent couple goal with is shown).
 */
export async function getCoupleSpace(userId: string, opts: { today: string; tz: string; weekStartsOn: number }, now = new Date()) {
  const mine = await db()
    .select({ goalId: s.goalParticipants.goalId, joinedAt: s.goals.createdAt })
    .from(s.goalParticipants)
    .innerJoin(s.goals, eq(s.goals.id, s.goalParticipants.goalId))
    .where(and(eq(s.goalParticipants.userId, userId), eq(s.goalParticipants.status, "active"), eq(s.goals.kind, "couple")))
    .orderBy(desc(s.goals.createdAt));
  if (!mine.length) return null;
  const others = await db()
    .select({ goalId: s.goalParticipants.goalId, userId: s.goalParticipants.userId, name: s.users.name, email: s.users.email })
    .from(s.goalParticipants)
    .innerJoin(s.users, eq(s.users.id, s.goalParticipants.userId))
    .where(and(inArray(s.goalParticipants.goalId, mine.map((m) => m.goalId)), eq(s.goalParticipants.status, "active"), ne(s.goalParticipants.userId, userId)));
  const latest = mine.find((m) => others.some((o) => o.goalId === m.goalId));
  const allCards = await listSharedGoals(userId, opts.today, now);
  if (!latest) {
    // Couple goals still waiting for the partner to join.
    return { partner: null, goals: allCards.filter((c) => c.goal.kind === "couple"), days: [], activity: [] as FeedEntry[], combinedPct: null };
  }
  const partner = others.find((o) => o.goalId === latest.goalId)!;
  const goalIds = others.filter((o) => o.userId === partner.userId).map((o) => o.goalId);
  const goals: SharedGoalCard[] = allCards.filter((c) => goalIds.includes(c.goal.id));
  const me = (await db().select({ name: s.users.name, email: s.users.email }).from(s.users).where(eq(s.users.id, userId)))[0]!;

  const { start: dayStart, end: dayEnd } = dayBounds(opts.today, opts.tz);
  const week = weekOf(opts.today, opts.weekStartsOn);
  const weekStart = dayBounds(week[0]!, opts.tz).start;
  const weekEnd = dayBounds(week[6]!, opts.tz).end;
  const anchor = sql`coalesce(${s.tasks.scheduledStart}, ${s.tasks.dueAt})`;
  const rows = await db()
    .select({ t: s.tasks, goalTitle: s.goals.title, visibility: s.goals.visibility, role: s.goalParticipants.role })
    .from(s.tasks)
    .innerJoin(s.goals, eq(s.goals.id, s.tasks.goalId))
    .innerJoin(s.goalParticipants, and(eq(s.goalParticipants.goalId, s.goals.id), eq(s.goalParticipants.userId, userId)))
    .where(and(inArray(s.tasks.goalId, goalIds), inArray(s.tasks.userId, [userId, partner.userId]), sql`${anchor} >= ${weekStart}`, sql`${anchor} < ${weekEnd}`));

  const dayFor = (id: string, name: string, email: string): CoupleDay => {
    const theirs = rows.filter((r) => r.t.userId === id && !(r.t.completedBy && r.t.completedBy !== id));
    const at = (r: (typeof rows)[number]) => (r.t.scheduledStart ?? r.t.dueAt)!;
    const weekDone = theirs.filter((r) => r.t.status === "done").length;
    return {
      userId: id,
      name,
      email,
      today: rows
        .filter((r) => r.t.userId === id && at(r) >= dayStart && at(r) < dayEnd)
        .sort((a, b) => at(a).getTime() - at(b).getTime())
        .map((r) => ({
          title: id === userId || r.visibility === "everyone" || r.role !== "member" ? r.t.title : null,
          done: r.t.status === "done",
          goalTitle: r.goalTitle,
        })),
      weekDone,
      weekTotal: theirs.length,
      weekPct: completionPct(weekDone, theirs.length),
    };
  };

  const recent = await db()
    .select()
    .from(s.goalActivities)
    .where(and(inArray(s.goalActivities.goalId, goalIds), gte(s.goalActivities.createdAt, DateTime.fromJSDate(now).minus({ days: 30 }).toJSDate())))
    .orderBy(desc(s.goalActivities.createdAt))
    .limit(12);
  const privateGoals = new Set(goals.filter((g) => g.goal.visibility === "summary" && g.role === "member").map((g) => g.goal.id));
  const activity = await decorate(userId, "member", recent, (a) => privateGoals.has(a.goalId));

  return {
    partner: { userId: partner.userId, name: partner.name, email: partner.email },
    goals,
    days: [dayFor(userId, me.name, me.email), dayFor(partner.userId, partner.name, partner.email)],
    activity: activity.map((a) => (a.type === "activity" ? { ...a, goalId: recent.find((r) => r.id === a.id)!.goalId } : a)),
    combinedPct: goals.length ? Math.round(goals.reduce((sum, g) => sum + g.progress.pct, 0) / goals.length) : null,
  };
}
export type CoupleSpace = NonNullable<Awaited<ReturnType<typeof getCoupleSpace>>>;
