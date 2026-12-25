import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { DateTime } from "luxon";
import { PRIORITY_RANK, type JointMode, type ParticipantRole, type Priority, type TaskStatus } from "@/lib/constants";
import { dayBounds, instantToLocal, localToInstant } from "@/lib/domain/periods";
import { canAssign, canManageTask, completionPct, jointState, repeatRule, weekOf } from "@/lib/domain/shared-goals";
import type { SharedTaskEditInput, SharedTaskInput } from "@/lib/validation/shared-goal";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { recordActivity } from "./activity-log";
import { audit } from "./audit";
import { notify } from "./collab-notify";
import { requireGoalAccess, SharedGoalError } from "./shared-goals";
import { materializeRecurring, setTaskStatus, TaskError } from "./tasks";

/**
 * Tasks in shared goals. A shared task is an ordinary task owned by the person who does it, so it
 * shows up in their My Day, planner and reminders like any other. Assigning a task creates it for
 * someone else (`assigned_by` remembers who), and a joint task is one row per person sharing a
 * `joint_id`. Every function checks the caller's place in the goal through `requireGoalAccess`.
 */

const taskNotFound = () => new SharedGoalError("Task not found.", undefined, "not_found");
const OPEN: TaskStatus[] = ["todo", "in_progress", "blocked"];
const DEFAULT_MINUTES = 30;

async function userName(ex: Executor, userId: string) {
  const [u] = await ex.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, userId));
  return u?.name ?? "Someone";
}

async function activeIds(ex: Executor, goalId: string, userIds: string[]) {
  if (!userIds.length) return new Set<string>();
  const rows = await ex
    .select({ userId: s.goalParticipants.userId })
    .from(s.goalParticipants)
    .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.status, "active"), inArray(s.goalParticipants.userId, userIds)));
  return new Set(rows.map((r) => r.userId));
}

/** Load a task in a shared goal for someone taking part in that goal. Anyone else gets "Task not found". */
async function loadSharedTask(ex: Executor, userId: string, taskId: string, opts: { lock?: boolean } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(taskId)) throw taskNotFound();
  const [task] = await ex.select().from(s.tasks).where(eq(s.tasks.id, taskId));
  if (!task?.goalId) throw taskNotFound();
  try {
    const access = await requireGoalAccess(ex, userId, task.goalId, "view", opts);
    // Re-read under the goal lock so the row can't change between the check and the write.
    const [fresh] = opts.lock ? await ex.select().from(s.tasks).where(eq(s.tasks.id, taskId)) : [task];
    if (!fresh || fresh.goalId !== task.goalId) throw taskNotFound();
    return { task: fresh, goal: access.goal, role: access.role };
  } catch (err) {
    if (err instanceof SharedGoalError && err.code === "not_found") throw taskNotFound();
    throw err;
  }
}

async function assertMilestone(ex: Executor, goalId: string, milestoneId: string | null) {
  if (!milestoneId) return;
  const [m] = await ex
    .select({ id: s.goalMilestones.id })
    .from(s.goalMilestones)
    .where(and(eq(s.goalMilestones.id, milestoneId), eq(s.goalMilestones.goalId, goalId)));
  if (!m) throw new SharedGoalError("That milestone isn't part of this goal.", "milestoneId");
}

/** Turn the form's day and time (in the creator's zone) into task times. A day without a time is due by the end of that day. */
function timesFor(input: { date: string | null; time: string | null; durationMinutes: number | null }, tz: string) {
  if (!input.date) return { scheduledStart: null, scheduledEnd: null, dueAt: null, estimatedMinutes: input.durationMinutes };
  if (!input.time) return { scheduledStart: null, scheduledEnd: null, dueAt: localToInstant(input.date, "23:59", tz), estimatedMinutes: input.durationMinutes };
  const minutes = input.durationMinutes ?? DEFAULT_MINUTES;
  const start = localToInstant(input.date, input.time, tz);
  return { scheduledStart: start, scheduledEnd: new Date(start.getTime() + minutes * 60_000), dueAt: null, estimatedMinutes: minutes };
}

/** For "every week on Mon and Wed" starting on a Tuesday, the first one is Wednesday. */
function firstMatchingDate(date: string, byWeekday: number[] | null) {
  if (!byWeekday?.length) return date;
  let d = DateTime.fromISO(date);
  for (let i = 0; i < 7 && !byWeekday.includes(d.weekday); i++) d = d.plus({ days: 1 });
  return d.toISODate()!;
}

// ---------------------------------------------------------------- create

/**
 * Add a task to a shared goal. Everyone can add tasks for themselves; giving tasks to others needs
 * `canAssign`. Several people make it a joint task, one copy each, linked by a joint id.
 */
export async function createSharedTask(actorId: string, actorPrefs: s.Preferences, goalId: string, input: SharedTaskInput) {
  const tz = actorPrefs.timezone;
  const assignees = [...new Set(input.assignees)];
  const res = await db().transaction(async (tx) => {
    const { goal, role } = await requireGoalAccess(tx, actorId, goalId, "view", { lock: true });
    if (goal.status === "completed" || goal.status === "abandoned") {
      throw new SharedGoalError(`This goal is marked ${goal.status}. An owner or admin can reopen it in Settings to add tasks.`);
    }
    if (assignees.some((a) => a !== actorId) && !canAssign(role, goal.kind)) {
      throw new SharedGoalError("Only the goal's owner and admins can give tasks to other people. You can add tasks for yourself.", "assignees", "forbidden");
    }
    const active = await activeIds(tx, goalId, assignees);
    if (active.size !== assignees.length) throw new SharedGoalError("Someone you picked isn't part of this goal anymore.", "assignees");
    await assertMilestone(tx, goalId, input.milestoneId);

    const rule = input.date ? repeatRule(input.repeat, input.repeatDays, input.date) : null;
    const date = rule && input.date ? firstMatchingDate(input.date, rule.byWeekday) : input.date;
    const times = timesFor({ ...input, date }, tz);
    const jointId = assignees.length > 1 ? randomUUID() : null;
    const jointMode: JointMode | null = jointId ? input.jointMode : null;

    const created: s.Task[] = [];
    for (const userId of assignees) {
      let recurringRuleId: string | null = null;
      if (rule && date && input.time) {
        // Each person's copy repeats on its own rule, all in the creator's zone, so joint
        // occurrences line up at the same moment for everyone.
        const [r] = await tx
          .insert(s.recurringRules)
          .values({ userId, freq: rule.freq, interval: 1, byWeekday: rule.byWeekday, byMonthDay: null, startLocal: `${date}T${input.time}`, timezone: tz, untilDate: input.repeatUntil, count: null })
          .returning({ id: s.recurringRules.id });
        recurringRuleId = r!.id;
      }
      const [t] = await tx
        .insert(s.tasks)
        .values({
          userId,
          goalId,
          milestoneId: input.milestoneId,
          title: input.title,
          description: input.description,
          priority: input.priority,
          ...times,
          recurringRuleId,
          assignedBy: userId === actorId ? null : actorId,
          jointId,
          jointMode,
        })
        .returning();
      created.push(t!);
      await audit(tx, actorId, "task", t!.id, userId === actorId ? "task.created" : "task.assigned", {
        title: t!.title,
        goalId,
        assignee: userId,
        jointId,
        repeat: input.repeat,
      });
    }
    await recordActivity(tx, {
      goalId,
      actorId,
      kind: "task_added",
      subjectId: created[0]!.id,
      payload: { title: input.title, assignees: assignees, joint: jointMode, repeat: input.repeat },
    });
    return { goal, created, actorName: await userName(tx, actorId) };
  });

  for (const t of res.created) {
    if (t.userId === actorId) continue;
    await notify(t.userId, {
      event: "assigned",
      fireKey: `task-assigned:${t.id}`,
      title: res.created.length > 1 ? `${res.actorName} added a task for you both` : `${res.actorName} added a task for you`,
      body: `“${t.title}” in “${res.goal.title}”.`,
      url: `/together/${goalId}?tab=tasks`,
      goalId,
    }).catch((err) => console.error("[shared-tasks] notify failed", err));
  }
  return res.created;
}

// ---------------------------------------------------------------- change

/** Rows that stand for the same piece of work: the task itself, plus the other people's copies of a joint task for the same occurrence. */
async function slotRows(ex: Executor, t: s.Task) {
  if (!t.jointId) return [t];
  return ex
    .select()
    .from(s.tasks)
    .where(and(eq(s.tasks.jointId, t.jointId), t.scheduledStart ? eq(s.tasks.scheduledStart, t.scheduledStart) : isNull(s.tasks.scheduledStart)));
}

function sameInstant(a: Date | null, b: Date | null) {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

/** Edit a task (and the other copies of a joint task). The person doing it, whoever assigned it, or an owner or admin may. */
export async function updateSharedTask(actorId: string, actorPrefs: s.Preferences, taskId: string, input: SharedTaskEditInput) {
  return db().transaction(async (tx) => {
    const { task, goal, role } = await loadSharedTask(tx, actorId, taskId, { lock: true });
    if (!canManageTask({ userId: actorId, role, kind: goal.kind }, task)) throw new SharedGoalError("Only the person doing this task, whoever gave it to them, or an owner or admin can change it.", undefined, "forbidden");
    await assertMilestone(tx, goal.id, input.milestoneId);
    const times = timesFor(input, actorPrefs.timezone);
    const moved = !sameInstant(times.scheduledStart, task.scheduledStart) || !sameInstant(times.dueAt, task.dueAt);
    if (moved && task.recurringRuleId) {
      throw new SharedGoalError("To change when a repeating task happens, stop it repeating and add it again. You can still move a single day's copy.", "date");
    }
    const rows = await slotRows(tx, task);
    const patch = {
      title: input.title,
      description: input.description,
      priority: input.priority,
      milestoneId: input.milestoneId,
      ...(moved ? times : { estimatedMinutes: input.durationMinutes ?? task.estimatedMinutes }),
    };
    if (!moved && task.scheduledStart && input.durationMinutes) {
      Object.assign(patch, { scheduledEnd: new Date(task.scheduledStart.getTime() + input.durationMinutes * 60_000) });
    }
    await tx.update(s.tasks).set(patch).where(inArray(s.tasks.id, rows.map((r) => r.id)));
    await audit(tx, actorId, "task", task.id, "task.updated", { shared: true, goalId: goal.id, moved, title: input.title });
    return rows.length;
  });
}

/**
 * Give a task to someone else in the goal (or take it yourself). Moving a repeating task moves its
 * rule and its upcoming copies too; finished history stays with whoever did it.
 */
export async function reassignSharedTask(actorId: string, taskId: string, toUserId: string) {
  const res = await db().transaction(async (tx) => {
    const { task, goal, role } = await loadSharedTask(tx, actorId, taskId, { lock: true });
    if (!canManageTask({ userId: actorId, role, kind: goal.kind }, task)) throw new SharedGoalError("Only the person doing this task, whoever gave it to them, or an owner or admin can move it.", undefined, "forbidden");
    if (toUserId !== actorId && !canAssign(role, goal.kind)) throw new SharedGoalError("Only the goal's owner and admins can give tasks to other people.", "userId", "forbidden");
    if (task.jointId) throw new SharedGoalError("This task is shared by several people, so it can't move to one person. Delete it and add it again instead.");
    if (task.status === "done") throw new SharedGoalError("This task is already done, so it stays with the person who did it.");
    if (task.userId === toUserId) return null;
    if (!(await activeIds(tx, goal.id, [toUserId])).has(toUserId)) throw new SharedGoalError("That person isn't part of this goal.", "userId");

    const templateId = task.recurringRuleId ? task.id : null;
    const ids = [task.id];
    if (templateId) {
      const upcoming = await tx
        .select({ id: s.tasks.id })
        .from(s.tasks)
        .where(and(eq(s.tasks.recurrenceParentId, templateId), inArray(s.tasks.status, OPEN), gte(s.tasks.scheduledStart, new Date())));
      ids.push(...upcoming.map((u) => u.id));
      await tx.update(s.recurringRules).set({ userId: toUserId }).where(eq(s.recurringRules.id, task.recurringRuleId!));
    }
    // Reminders belong to the old owner; the new owner sets their own.
    await tx.delete(s.reminders).where(and(inArray(s.reminders.taskId, ids), eq(s.reminders.userId, task.userId)));
    await tx.delete(s.taskDependencies).where(or(inArray(s.taskDependencies.taskId, ids), inArray(s.taskDependencies.dependsOnTaskId, ids)));
    await tx
      .update(s.tasks)
      .set({ userId: toUserId, assignedBy: toUserId === actorId ? null : actorId, parentTaskId: null })
      .where(inArray(s.tasks.id, ids));
    await audit(tx, actorId, "task", task.id, "task.reassigned", { goalId: goal.id, from: task.userId, to: toUserId, moved: ids.length });
    return { goal, task, actorName: await userName(tx, actorId) };
  });
  if (res && toUserId !== actorId) {
    await notify(toUserId, {
      event: "assigned",
      fireKey: `task-assigned:${res.task.id}:${Date.now()}`,
      title: `${res.actorName} passed a task to you`,
      body: `“${res.task.title}” in “${res.goal.title}”.`,
      url: `/together/${res.goal.id}?tab=tasks`,
      goalId: res.goal.id,
    }).catch((err) =>
      console.error("[shared-tasks] notify failed", err),
    );
  }
  return Boolean(res);
}

/**
 * Delete a task. `one` removes this occurrence (every person's copy of it, for a joint task).
 * `series` stops a repeating task from this occurrence on; earlier and finished ones stay as history.
 */
export async function deleteSharedTask(actorId: string, taskId: string, scope: "one" | "series" = "one") {
  return db().transaction(async (tx) => {
    const { task, goal, role } = await loadSharedTask(tx, actorId, taskId, { lock: true });
    if (!canManageTask({ userId: actorId, role, kind: goal.kind }, task)) throw new SharedGoalError("Only the person doing this task, whoever gave it to them, or an owner or admin can delete it.", undefined, "forbidden");

    if (scope === "series") {
      const repeating = task.recurringRuleId || task.recurrenceParentId;
      if (!repeating) throw new SharedGoalError("This task doesn't repeat.");
      const templates = task.jointId
        ? await tx.select().from(s.tasks).where(and(eq(s.tasks.jointId, task.jointId), isNotNull(s.tasks.recurringRuleId), isNull(s.tasks.recurrenceParentId)))
        : await tx.select().from(s.tasks).where(eq(s.tasks.id, task.recurrenceParentId ?? task.id));
      const templateIds = templates.map((t) => t.id);
      const from = task.scheduledStart ?? new Date();
      const removed = templateIds.length
        ? await tx
            .delete(s.tasks)
            .where(and(or(inArray(s.tasks.id, templateIds), inArray(s.tasks.recurrenceParentId, templateIds)), ne(s.tasks.status, "done"), gte(s.tasks.scheduledStart, from)))
            .returning({ id: s.tasks.id })
        : [];
      const ruleIds = templates.map((t) => t.recurringRuleId).filter((r): r is string => Boolean(r));
      if (ruleIds.length) await tx.delete(s.recurringRules).where(inArray(s.recurringRules.id, ruleIds));
      await audit(tx, actorId, "task", task.id, "task.series_stopped", { goalId: goal.id, removed: removed.length });
      return removed.length;
    }

    const rows = await slotRows(tx, task);
    const ids = rows.map((r) => r.id);
    const ruleIds = rows.map((r) => r.recurringRuleId).filter((r): r is string => Boolean(r));
    await tx.delete(s.tasks).where(inArray(s.tasks.id, ids));
    // Deleting the first occurrence of a repeating task ends the repeat as well.
    if (ruleIds.length) await tx.delete(s.recurringRules).where(inArray(s.recurringRules.id, ruleIds));
    await audit(tx, actorId, "task", task.id, "task.deleted", { shared: true, goalId: goal.id, title: task.title, copies: ids.length });
    return ids.length;
  });
}

/** Tick off (or reopen) your own task, or your part of a joint task. Only the person doing it can. */
export async function setSharedTaskDone(actorId: string, actorPrefs: s.Preferences, taskId: string, done: boolean) {
  const { task } = await loadSharedTask(db(), actorId, taskId);
  if (task.userId !== actorId) {
    const name = await userName(db(), task.userId);
    throw new SharedGoalError(`Only ${name} can tick this off.`, undefined, "forbidden");
  }
  try {
    return await setTaskStatus(actorId, actorPrefs, taskId, done ? "done" : "todo");
  } catch (err) {
    if (err instanceof TaskError) throw new SharedGoalError(err.message);
    throw err;
  }
}

// ---------------------------------------------------------------- board (daily and weekly views)

export type BoardPart = { taskId: string; userId: string; name: string; done: boolean; doneByOther: boolean };

export type BoardItem = {
  key: string;
  /** A task to open or act on: the viewer's own copy when they have one. */
  taskId: string;
  title: string;
  description: string;
  priority: Priority;
  /** Local date in the viewer's zone, or null for "any time". */
  day: string | null;
  /** Local start time, when the task has one. */
  time: string | null;
  durationMinutes: number | null;
  recurring: boolean;
  milestoneId: string | null;
  milestoneTitle: string | null;
  assignedBy: { id: string; name: string } | null;
  /** The person doing it (for joint tasks, see `joint`). */
  owner: { id: string; name: string };
  joint: { mode: JointMode; parts: BoardPart[]; done: number; total: number } | null;
  status: TaskStatus;
  complete: boolean;
  overdue: boolean;
  /** The viewer's own copy, which they can tick off. */
  myTaskId: string | null;
  myDone: boolean;
  canManage: boolean;
};

export type BoardPerson = { userId: string; name: string; email: string; role: ParticipantRole; done: number; total: number; pct: number | null };

export type SharedBoard = Awaited<ReturnType<typeof getSharedBoard>>;

type Row = { task: s.Task; ownerName: string; assignerName: string | null; milestoneTitle: string | null };

function groupRows(rows: Row[], viewerId: string, viewer: { role: ParticipantRole; kind: s.Goal["kind"] }, tz: string, now: Date): BoardItem[] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const key = r.task.jointId ? `${r.task.jointId}:${r.task.scheduledStart?.getTime() ?? "any"}` : r.task.id;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const items: BoardItem[] = [];
  for (const [key, rs] of groups) {
    const mine = rs.find((r) => r.task.userId === viewerId);
    const lead = mine ?? rs[0]!;
    const t = lead.task;
    const anchor = t.scheduledStart ?? t.dueAt;
    const parts = rs
      .map((r) => ({ taskId: r.task.id, userId: r.task.userId, name: r.ownerName, done: r.task.status === "done", doneByOther: Boolean(r.task.completedBy && r.task.completedBy !== r.task.userId) }))
      .sort((a, b) => (a.userId === viewerId ? -1 : b.userId === viewerId ? 1 : a.name.localeCompare(b.name)));
    const joint = t.jointId && t.jointMode ? { mode: t.jointMode, parts, ...jointState(t.jointMode, parts) } : null;
    const complete = joint ? joint.complete : t.status === "done";
    const due = t.scheduledEnd ?? t.dueAt;
    items.push({
      key,
      taskId: t.id,
      title: t.title,
      description: t.description,
      priority: t.priority,
      day: anchor ? instantToLocal(anchor, tz).date : null,
      time: t.scheduledStart ? instantToLocal(t.scheduledStart, tz).time : null,
      durationMinutes: t.estimatedMinutes,
      recurring: Boolean(t.recurringRuleId || t.recurrenceParentId),
      milestoneId: t.milestoneId,
      milestoneTitle: lead.milestoneTitle,
      assignedBy: t.assignedBy ? { id: t.assignedBy, name: lead.assignerName ?? "Someone" } : null,
      owner: { id: t.userId, name: lead.ownerName },
      joint: joint ? { mode: joint.mode, parts: joint.parts, done: joint.done, total: joint.total } : null,
      status: t.status,
      complete,
      overdue: !complete && Boolean(due && due < now),
      myTaskId: mine?.task.id ?? null,
      myDone: mine ? mine.task.status === "done" : false,
      canManage: rs.some((r) => canManageTask({ userId: viewerId, role: viewer.role, kind: viewer.kind }, r.task)),
    });
  }
  const rank = (i: BoardItem) => (i.complete ? 1 : 0);
  return items.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.day ?? "9999").localeCompare(b.day ?? "9999") ||
      (a.time ?? "99:99").localeCompare(b.time ?? "99:99") ||
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      a.title.localeCompare(b.title),
  );
}

/** How much each person finished out of what was theirs. A joint "any" task someone else did doesn't count for or against you. */
function personStats(rows: s.Task[], userId: string) {
  const theirs = rows.filter((t) => t.userId === userId && !(t.completedBy && t.completedBy !== userId));
  const done = theirs.filter((t) => t.status === "done").length;
  return { done, total: theirs.length, pct: completionPct(done, theirs.length) };
}

/** Work units for team totals: a joint "all" task counts once per person, everything else once. */
function teamStats(items: BoardItem[]) {
  let done = 0;
  let total = 0;
  for (const i of items) {
    if (i.joint?.mode === "all") {
      total += i.joint.total;
      done += i.joint.done;
    } else {
      total += 1;
      done += i.complete ? 1 : 0;
    }
  }
  return { done, total, pct: completionPct(done, total) };
}

/**
 * Everything the goal's Tasks tab shows for one day or one week: who does what, joint tasks merged
 * into one line, and each person's and the team's completion. Respects the goal's visibility: when
 * the owner keeps task names private, members see their own tasks (and joint tasks they share) only.
 */
export async function getSharedBoard(
  viewerId: string,
  goalId: string,
  opts: { view: "day" | "week"; date: string; tz: string; weekStartsOn: number },
  now = new Date(),
) {
  const { goal, role } = await requireGoalAccess(db(), viewerId, goalId, "view");
  const days = opts.view === "week" ? weekOf(opts.date, opts.weekStartsOn) : [opts.date];
  const from = dayBounds(days[0]!, opts.tz).start;
  const to = dayBounds(days[days.length - 1]!, opts.tz).end;

  const people = await db()
    .select({ userId: s.goalParticipants.userId, name: s.users.name, email: s.users.email, role: s.goalParticipants.role, joinedAt: s.goalParticipants.joinedAt })
    .from(s.goalParticipants)
    .innerJoin(s.users, eq(s.users.id, s.goalParticipants.userId))
    .where(and(eq(s.goalParticipants.goalId, goalId), eq(s.goalParticipants.status, "active")))
    .orderBy(asc(s.goalParticipants.joinedAt));
  // Repeating tasks are stored as concrete copies; make sure this window's exist for everyone.
  await Promise.all(people.map((p) => materializeRecurring(p.userId, from, to, goalId)));

  const showAll = goal.visibility === "everyone" || role !== "member";
  const visible: SQL | undefined = showAll
    ? undefined
    : or(
        eq(s.tasks.userId, viewerId),
        sql`${s.tasks.jointId} in (select joint_id from tasks where user_id = ${viewerId} and goal_id = ${goalId} and joint_id is not null)`,
      );
  const anchor = sql`coalesce(${s.tasks.scheduledStart}, ${s.tasks.dueAt})`;
  const inWindow = and(sql`${anchor} >= ${from}`, sql`${anchor} < ${to}`);
  const includesToday = days.includes(instantToLocal(now, opts.tz).date);
  const assigner = sql<string | null>`(select name from users where id = ${s.tasks.assignedBy})`;

  const select = () =>
    db()
      .select({ task: s.tasks, ownerName: s.users.name, assignerName: assigner, milestoneTitle: s.goalMilestones.title })
      .from(s.tasks)
      .innerJoin(s.users, eq(s.users.id, s.tasks.userId))
      .leftJoin(s.goalMilestones, eq(s.goalMilestones.id, s.tasks.milestoneId));

  const [dated, everyoneDated, anytime, earlier] = await Promise.all([
    select()
      .where(and(eq(s.tasks.goalId, goalId), inWindow, visible))
      .limit(1000),
    // Totals always count everyone's work, even when task names are private.
    showAll ? Promise.resolve(null) : select().where(and(eq(s.tasks.goalId, goalId), inWindow)).limit(1000),
    // Tasks with no day: open ones, plus ones finished during this window.
    select()
      .where(
        and(
          eq(s.tasks.goalId, goalId),
          isNull(s.tasks.scheduledStart),
          isNull(s.tasks.dueAt),
          or(inArray(s.tasks.status, OPEN), and(gte(s.tasks.completedAt, from), lt(s.tasks.completedAt, to))),
          visible,
        ),
      )
      .limit(200),
    // Still open from before this window (only when looking at the current day or week).
    includesToday
      ? select()
          .where(and(eq(s.tasks.goalId, goalId), sql`${anchor} < ${from}`, inArray(s.tasks.status, OPEN), visible))
          .orderBy(asc(anchor))
          .limit(100)
      : Promise.resolve([] as Row[]),
  ]);

  const viewer = { role, kind: goal.kind };
  const items = groupRows(dated, viewerId, viewer, opts.tz, now);
  const anytimeItems = groupRows(anytime, viewerId, viewer, opts.tz, now);
  const earlierItems = groupRows(earlier, viewerId, viewer, opts.tz, now);
  const countable = everyoneDated ? groupRows(everyoneDated, viewerId, viewer, opts.tz, now) : items;
  const windowRows = (everyoneDated ?? dated).map((r) => r.task);

  return {
    goal,
    role,
    view: opts.view,
    date: opts.date,
    days,
    showAll,
    canAssign: canAssign(role, goal.kind),
    people: people.map(
      (p): BoardPerson => ({ userId: p.userId, name: p.name, email: p.email, role: p.role, ...personStats(windowRows, p.userId) }),
    ),
    items,
    anytime: anytimeItems,
    earlier: earlierItems,
    team: teamStats(countable),
    perDay: days.map((d) => ({ date: d, ...teamStats(countable.filter((i) => i.day === d)) })),
    milestones: await db()
      .select({ id: s.goalMilestones.id, title: s.goalMilestones.title })
      .from(s.goalMilestones)
      .where(and(eq(s.goalMilestones.goalId, goalId), isNull(s.goalMilestones.completedAt)))
      .orderBy(asc(s.goalMilestones.sortOrder)),
  };
}
