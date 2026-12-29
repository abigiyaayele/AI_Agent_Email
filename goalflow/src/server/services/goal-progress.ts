import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { expectedPct } from "@/lib/domain/pace";
import { forecast, milestoneTimeline, monthsBetween, objectivesByMonth } from "@/lib/domain/milestones";
import { can } from "@/lib/domain/shared-goals";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { deliverDuePushes, sendDigests } from "./collab-notify";
import { snapshotGoal } from "./goals";
import { sendBillReminders } from "./money";
import { runHouseholdJobs } from "./household";
import { runTravelJobs } from "./travel";
import { listSharedGoals, requireGoalAccess } from "./shared-goals";

/**
 * Read side of a shared goal's Milestones tab (timeline, monthly objectives, progress over time and
 * a forecast) and of the goal history page, plus the daily progress snapshot job.
 */

export type MilestoneItem = {
  id: string;
  kind: "milestone" | "objective";
  title: string;
  dueDate: string | null;
  periodStart: string | null;
  completedAt: Date | null;
  sortOrder: number;
  targetValue: number | null;
  assignee: { id: string; name: string } | null;
  completedBy: string | null;
  tasksDone: number;
  tasksTotal: number;
  /** Whether the viewer may tick it off. */
  canToggle: boolean;
  /** Finished on or before its date. */
  onTime: boolean | null;
};

export async function getMilestonesView(viewerId: string, goalId: string, opts: { today: string; tz: string }) {
  const { goal, role } = await requireGoalAccess(db(), viewerId, goalId, "view");
  const [rows, people, taskCounts, snaps] = await Promise.all([
    db().select().from(s.goalMilestones).where(and(eq(s.goalMilestones.goalId, goalId), ne(s.goalMilestones.kind, "item"))).orderBy(asc(s.goalMilestones.sortOrder), asc(s.goalMilestones.createdAt)),
    db()
      .select({ id: s.users.id, name: s.users.name, email: s.users.email, status: s.goalParticipants.status })
      .from(s.goalParticipants)
      .innerJoin(s.users, eq(s.users.id, s.goalParticipants.userId))
      .where(eq(s.goalParticipants.goalId, goalId)),
    db()
      .select({
        milestoneId: s.tasks.milestoneId,
        done: sql<number>`count(*) filter (where ${s.tasks.status} = 'done')::int`,
        total: sql<number>`count(*)::int`,
      })
      .from(s.tasks)
      .where(and(eq(s.tasks.goalId, goalId), sql`${s.tasks.milestoneId} is not null`))
      .groupBy(s.tasks.milestoneId),
    db()
      .select({ at: s.progressSnapshots.capturedAt, pct: s.progressSnapshots.progressPct })
      .from(s.progressSnapshots)
      .where(eq(s.progressSnapshots.goalId, goalId))
      .orderBy(asc(s.progressSnapshots.capturedAt)),
  ]);
  const name = (id: string | null) => {
    const p = people.find((x) => x.id === id);
    return p ? p.name || p.email : null;
  };
  const manage = can(role, "manage_milestones");
  const items: MilestoneItem[] = rows.map((m) => {
    const c = taskCounts.find((t) => t.milestoneId === m.id);
    return {
      id: m.id,
      kind: m.kind as Exclude<typeof m.kind, "item">,
      title: m.title,
      dueDate: m.dueDate,
      periodStart: m.periodStart,
      completedAt: m.completedAt,
      sortOrder: m.sortOrder,
      targetValue: m.targetValue,
      assignee: m.assigneeId ? { id: m.assigneeId, name: name(m.assigneeId) ?? "Someone" } : null,
      completedBy: name(m.completedBy),
      tasksDone: c?.done ?? 0,
      tasksTotal: c?.total ?? 0,
      canToggle: !m.assigneeId || m.assigneeId === viewerId || manage,
      onTime: m.completedAt && m.dueDate ? DateTime.fromJSDate(m.completedAt, { zone: opts.tz }).toISODate()! <= m.dueDate : null,
    };
  });
  const milestones = milestoneTimeline(items.filter((i) => i.kind === "milestone"), opts.today);
  const objectives = objectivesByMonth(items.filter((i) => i.kind === "objective"));

  // One point per day (the last snapshot of each local day) keeps the chart readable.
  const byDay = new Map<string, number>();
  for (const p of snaps) byDay.set(DateTime.fromJSDate(p.at, { zone: opts.tz }).toISODate()!, p.pct);
  const chart = [...byDay.entries()].map(([day, pct]) => ({ day, pct, expected: expectedPct(goal.startDate, goal.targetDate, day) }));
  const ms = items.filter((i) => i.kind === "milestone");
  const done = items.filter((i) => i.completedAt);
  return {
    goal,
    role,
    manage,
    milestones,
    objectives,
    months: monthsBetween(goal.startDate, goal.targetDate),
    people: people.filter((p) => p.status === "active").map((p) => ({ id: p.id, name: p.name || p.email })),
    chart,
    forecast: forecast(snaps, goal.targetDate, opts.today),
    stats: {
      milestonesDone: ms.filter((m) => m.completedAt).length,
      milestonesTotal: ms.length,
      onTime: done.filter((m) => m.onTime).length,
      late: done.filter((m) => m.onTime === false).length,
      overdue: items.filter((m) => !m.completedAt && m.dueDate && m.dueDate < opts.today).length,
      objectivesDone: items.filter((m) => m.kind === "objective" && m.completedAt).length,
      objectivesTotal: items.filter((m) => m.kind === "objective").length,
    },
  };
}
export type MilestonesView = Awaited<ReturnType<typeof getMilestonesView>>;

// ---------------------------------------------------------------- history

/** Shared goals that are finished or given up, newest first, with their final numbers. */
export async function listGoalHistory(userId: string, today: string) {
  const cards = (await listSharedGoals(userId, today)).filter((c) => c.goal.status === "completed" || c.goal.status === "abandoned");
  const ids = cards.map((c) => c.goal.id);
  const cheers = ids.length
    ? await db()
        .select({ goalId: s.goalComments.goalId, n: sql<number>`count(*)::int` })
        .from(s.goalComments)
        .where(inArray(s.goalComments.goalId, ids))
        .groupBy(s.goalComments.goalId)
    : [];
  return cards
    .map((c) => {
      const end = c.goal.completedAt ? DateTime.fromJSDate(c.goal.completedAt).toISODate()! : c.goal.updatedAt ? DateTime.fromJSDate(c.goal.updatedAt).toISODate()! : today;
      const days = Math.max(1, Math.round(DateTime.fromISO(end).diff(DateTime.fromISO(c.goal.startDate), "days").days) + 1);
      const tasksDone = c.people.reduce((n, p) => n + p.done, 0);
      const top = [...c.people].sort((a, b) => b.done - a.done)[0];
      return {
        ...c,
        endedOn: end,
        days,
        tasksDone,
        messages: cheers.find((x) => x.goalId === c.goal.id)?.n ?? 0,
        topContributor: top && top.done > 0 && c.people.length > 1 ? { name: top.name || top.email, done: top.done } : null,
        early: c.goal.status === "completed" ? end <= c.goal.targetDate : null,
      };
    })
    .sort((a, b) => b.endedOn.localeCompare(a.endedOn));
}
export type HistoryItem = Awaited<ReturnType<typeof listGoalHistory>>[number];

// ---------------------------------------------------------------- daily snapshots

/**
 * One automatic progress snapshot per active shared goal per day, so the progress chart has a
 * point for every day even when nobody records a number. Safe to run often or twice at once: a
 * transaction-scoped advisory lock serialises runs, and a goal that already has today's
 * snapshot is skipped.
 */
export async function snapshotSharedGoals(now = new Date()) {
  const dayStart = DateTime.fromJSDate(now, { zone: "UTC" }).startOf("day").toJSDate();
  return db().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('goalflow:daily-snapshots'))`);
    // Only goals still missing today's automatic snapshot, so frequent runs cost one query.
    const goals = await tx
      .select({ id: s.goals.id, userId: s.goals.userId })
      .from(s.goals)
      .where(
        and(
          ne(s.goals.kind, "personal"),
          eq(s.goals.status, "active"),
          sql`not exists (select 1 from ${s.progressSnapshots} p where p.goal_id = ${s.goals.id} and p.source = 'auto' and p.note is null and p.captured_at >= ${dayStart})`,
        ),
      );
    let made = 0;
    for (const g of goals) {
      const snap = await snapshotGoal(tx, g.userId, g.id, "auto", null);
      if (snap && snap.capturedAt.getTime() !== now.getTime()) {
        await tx.update(s.progressSnapshots).set({ capturedAt: now }).where(eq(s.progressSnapshots.id, snap.id));
      }
      made++;
    }
    return made;
  });
}

/** Everything the scheduler runs for shared goals, each step isolated so one failure doesn't stop the rest. */
export async function runCollabJobs(now = new Date()) {
  const out = { pushes: 0, digests: 0, snapshots: 0, bills: 0, household: 0, travel: 0 };
  const steps: [keyof typeof out, () => Promise<number>][] = [
    ["pushes", () => deliverDuePushes(now)],
    ["digests", () => sendDigests(now)],
    ["snapshots", () => snapshotSharedGoals(now)],
    // Not a shared-goal job, but it runs on the same schedulers: bill reminders from Money & Budgeting.
    ["bills", () => sendBillReminders(now)],
    // Household: repeating shopping lists, chore reminders and low-stock alerts.
    ["household", () => runHouseholdJobs(now)],
    // Travel: a week and a day before a trip, with document expiry warnings.
    ["travel", () => runTravelJobs(now)],
  ];
  for (const [k, fn] of steps) {
    try {
      out[k] = await fn();
    } catch (err) {
      console.error(`[collab-jobs] ${k} failed`, err);
    }
  }
  return out;
}
