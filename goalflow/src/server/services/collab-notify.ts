import { and, asc, eq, gt, inArray, isNotNull, isNull, like, lte, ne, sql } from "drizzle-orm";
import { COLLAB_DAILY_CAP, type Channel, type CollabEvent, type CollabFrequency } from "@/lib/constants";
import { digestDue, digestText, frequencyFor, quietUntil } from "@/lib/domain/collab-notify";
import { todayIn } from "@/lib/domain/periods";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { deliverNotification } from "@/server/notifications/deliver";

/**
 * Every shared-goal notification goes through here, so each person's choices apply in one place:
 * per-event "right away / daily summary / off", muted goals, quiet hours (push and email wait until
 * the sleep window ends) and a daily cap on instant ones. Imports no other services, so the
 * activity log and every shared-goal service can call it.
 */
export type CollabMessage = {
  event: CollabEvent;
  /** Idempotency key: the same event is saved at most once per person, even if a job retries. */
  fireKey: string;
  title: string;
  body: string;
  url: string;
  goalId?: string | null;
};

const external = (channels: Channel[]) => channels.filter((c) => c !== "in_app");

/**
 * Decide what to do with one message for one person and save it: nothing, a digest item, or an
 * inbox notification (with push/email due now or after quiet hours). Safe inside a transaction;
 * returns the notification when its push is due now, for the caller to deliver after commit.
 */
export async function routeCollab(ex: Executor, userId: string, m: CollabMessage, now = new Date()): Promise<s.Notification | null> {
  const [prefs, saved] = await Promise.all([
    ex
      .select({ tz: s.userPreferences.timezone, sleepStart: s.userPreferences.sleepStart, sleepEnd: s.userPreferences.sleepEnd, channels: s.userPreferences.defaultChannels })
      .from(s.userPreferences)
      .where(eq(s.userPreferences.userId, userId))
      .then((r) => r[0]),
    ex
      .select({ eventKind: s.notificationPreferences.eventKind, frequency: s.notificationPreferences.frequency })
      .from(s.notificationPreferences)
      .where(eq(s.notificationPreferences.userId, userId)),
  ]);
  let freq: CollabFrequency = frequencyFor(saved, m.event);
  if (freq === "off") return null;
  if (m.goalId && m.event !== "invites") {
    const [p] = await ex
      .select({ muted: s.goalParticipants.muted })
      .from(s.goalParticipants)
      .where(and(eq(s.goalParticipants.goalId, m.goalId), eq(s.goalParticipants.userId, userId)));
    if (p?.muted) return null;
  }
  if (freq === "instant") {
    const [c] = await ex
      .select({ n: sql<number>`count(*)::int` })
      .from(s.notifications)
      .where(and(eq(s.notifications.userId, userId), isNotNull(s.notifications.eventKind), gt(s.notifications.createdAt, new Date(now.getTime() - 86_400_000))));
    if ((c?.n ?? 0) >= COLLAB_DAILY_CAP) freq = "digest";
  }
  if (freq === "digest") {
    await ex
      .insert(s.collabDigestItems)
      .values({ userId, goalId: m.goalId ?? null, eventKind: m.event, fireKey: m.fireKey, title: m.title, body: m.body, url: m.url })
      .onConflictDoNothing({ target: s.collabDigestItems.fireKey });
    return null;
  }
  const channels = external(prefs?.channels ?? ["in_app", "push"]);
  const quiet = channels.length && prefs ? quietUntil(now, prefs.tz, prefs.sleepStart, prefs.sleepEnd) : null;
  const [n] = await ex
    .insert(s.notifications)
    .values({
      userId,
      fireKey: m.fireKey,
      title: m.title,
      body: m.body,
      url: m.url,
      eventKind: m.event,
      deliveredChannels: ["in_app"],
      pushAfter: channels.length ? (quiet ?? now) : null,
    })
    .onConflictDoNothing({ target: s.notifications.fireKey })
    .returning();
  return n && n.pushAfter && n.pushAfter.getTime() <= now.getTime() ? n : null;
}

/** Send a notification's push/email now, once: whoever clears push_after first sends it. */
async function sendNow(n: s.Notification) {
  const [claimed] = await db()
    .update(s.notifications)
    .set({ pushAfter: null })
    .where(and(eq(s.notifications.id, n.id), isNotNull(s.notifications.pushAfter)))
    .returning();
  if (!claimed) return;
  const [prefs] = await db().select({ channels: s.userPreferences.defaultChannels }).from(s.userPreferences).where(eq(s.userPreferences.userId, n.userId));
  const channels = external(prefs?.channels ?? ["in_app", "push"]);
  if (channels.length) await deliverNotification(claimed, channels).catch((err) => console.error("[collab-notify] delivery failed", err));
}

/** For callers outside a transaction: save the message and send its push straight away if it's due. */
export async function notify(userId: string, m: CollabMessage) {
  const n = await routeCollab(db(), userId, m);
  if (n) await sendNow(n);
}

/** Send push/email that's due: held back by quiet hours, or saved inside a transaction. */
export async function deliverDuePushes(now = new Date(), limit = 200) {
  const due = await db()
    .select()
    .from(s.notifications)
    .where(and(isNotNull(s.notifications.pushAfter), lte(s.notifications.pushAfter, now)))
    .orderBy(asc(s.notifications.pushAfter))
    .limit(limit);
  for (const n of due) await sendNow(n);
  return due.length;
}

/**
 * Tell the other people in a goal about an activity, inside the transaction that recorded it.
 * Task completions respect the goal's privacy: with private task names, members read "a task".
 */
export async function fanOutActivity(ex: Executor, a: s.GoalActivity) {
  const event: CollabEvent | null =
    a.kind === "milestone_reached" ? "milestone" : a.kind === "goal_completed" ? "goal_completed" : a.kind === "task_completed" ? "task_completed" : null;
  if (!event || !a.actorId) return;
  const [goal] = await ex.select({ title: s.goals.title, visibility: s.goals.visibility }).from(s.goals).where(eq(s.goals.id, a.goalId));
  if (!goal) return;
  const [actor] = await ex.select({ name: s.users.name, email: s.users.email }).from(s.users).where(eq(s.users.id, a.actorId));
  const name = actor?.name || actor?.email || "Someone";
  const people = await ex
    .select({ userId: s.goalParticipants.userId, role: s.goalParticipants.role })
    .from(s.goalParticipants)
    .where(and(eq(s.goalParticipants.goalId, a.goalId), eq(s.goalParticipants.status, "active"), ne(s.goalParticipants.userId, a.actorId)));
  const p = a.payload as Record<string, unknown>;
  const title = typeof p.title === "string" ? p.title : "";
  for (const person of people.slice(0, 50)) {
    let head: string;
    let body = `In “${goal.title}”.`;
    if (event === "milestone") head = p.objective ? `${name} hit the objective “${title}”` : `${name} reached “${title}” 🎉`;
    else if (event === "goal_completed") {
      head = `“${goal.title}” is complete 🎉`;
      body = `${name} marked it done. Well done, all of you!`;
    } else head = goal.visibility === "summary" && person.role === "member" ? `${name} finished a task` : `${name} finished “${title}”`;
    await routeCollab(ex, person.userId, { event, fireKey: `activity:${a.id}:${person.userId}`, title: head, body, url: `/together/${a.goalId}?tab=activity`, goalId: a.goalId });
  }
}

/** An activity was taken back (a task reopened, a milestone unticked): drop its unsent summary lines. */
export async function forgetActivity(ex: Executor, activityIds: string[]) {
  for (const id of activityIds) {
    await ex.delete(s.collabDigestItems).where(and(like(s.collabDigestItems.fireKey, `activity:${id}:%`), isNull(s.collabDigestItems.sentAt)));
  }
}

/**
 * Send each person's daily summary once their evening review time has passed (and they're not in
 * quiet hours). One summary per person per local day: its fire key carries the date, so a retried
 * or overlapping run can't send two, and items that arrive after it wait for the next day.
 */
export async function sendDigests(now = new Date()) {
  const users = await db().selectDistinct({ userId: s.collabDigestItems.userId }).from(s.collabDigestItems).where(isNull(s.collabDigestItems.sentAt));
  let sent = 0;
  for (const { userId } of users) {
    const [prefs] = await db().select().from(s.userPreferences).where(eq(s.userPreferences.userId, userId));
    const tz = prefs?.timezone ?? "UTC";
    if (!digestDue(now, tz, prefs?.dailyReviewTime ?? "20:00")) continue;
    if (prefs && quietUntil(now, tz, prefs.sleepStart, prefs.sleepEnd)) continue;
    const n = await db().transaction(async (tx) => {
      const items = await tx
        .select()
        .from(s.collabDigestItems)
        .where(and(eq(s.collabDigestItems.userId, userId), isNull(s.collabDigestItems.sentAt)))
        .orderBy(asc(s.collabDigestItems.createdAt))
        .for("update", { skipLocked: true });
      if (!items.length) return null;
      const text = digestText(items);
      const goals = new Set(items.map((i) => i.goalId));
      const only = goals.size === 1 ? [...goals][0] : null;
      const [row] = await tx
        .insert(s.notifications)
        .values({
          userId,
          fireKey: `digest:${userId}:${todayIn(tz, now)}`,
          title: text.title,
          body: text.body,
          url: only ? `/together/${only}?tab=activity` : "/together",
          deliveredChannels: ["in_app"],
          pushAfter: now,
        })
        .onConflictDoNothing({ target: s.notifications.fireKey })
        .returning();
      if (!row) return null;
      await tx.update(s.collabDigestItems).set({ sentAt: now }).where(inArray(s.collabDigestItems.id, items.map((i) => i.id)));
      return row;
    });
    if (n) {
      sent++;
      await sendNow(n);
    }
  }
  return sent;
}

// ---------------------------------------------------------------- preferences

export async function getCollabPreferences(userId: string) {
  return db()
    .select({ eventKind: s.notificationPreferences.eventKind, frequency: s.notificationPreferences.frequency })
    .from(s.notificationPreferences)
    .where(eq(s.notificationPreferences.userId, userId));
}

export async function saveCollabPreferences(userId: string, prefs: Partial<Record<CollabEvent, CollabFrequency>>) {
  const rows = Object.entries(prefs).map(([eventKind, frequency]) => ({ userId, eventKind: eventKind as CollabEvent, frequency: frequency! }));
  if (!rows.length) return;
  await db()
    .insert(s.notificationPreferences)
    .values(rows)
    .onConflictDoUpdate({ target: [s.notificationPreferences.userId, s.notificationPreferences.eventKind], set: { frequency: sql`excluded.frequency`, updatedAt: new Date() } });
}

/** Mute or unmute one goal for yourself. Only for goals you're actively in. */
export async function setGoalMuted(userId: string, goalId: string, muted: boolean) {
  const r = await db()
    .update(s.goalParticipants)
    .set({ muted })
    .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.userId, userId), eq(s.goalParticipants.status, "active")))
    .returning({ id: s.goalParticipants.id });
  return r.length > 0;
}

/** How many summary lines are waiting, to show on the settings page. */
export async function pendingDigestCount(userId: string) {
  const [r] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(s.collabDigestItems)
    .where(and(eq(s.collabDigestItems.userId, userId), isNull(s.collabDigestItems.sentAt)));
  return r?.n ?? 0;
}
