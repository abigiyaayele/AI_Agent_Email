import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { PRIORITY_RANK, type Priority, type TaskStatus } from "@/lib/constants";
import { remainingMinutes } from "@/lib/domain/estimation";
import { dayBounds, formatInstant, instantToLocal, localToInstant } from "@/lib/domain/periods";
import { occurrencesBetween } from "@/lib/domain/recurrence";
import { commitmentsOn, findConflicts, type Interval } from "@/lib/domain/scheduling";
import { carryOverPatch, parseLocalDateTime, statusPatch, TransitionError } from "@/lib/domain/tasks";
import type { BulkTaskInput, QuickTaskSchema, TaskInput } from "@/lib/validation/task";
import type { z } from "zod";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { taskStatusActivity } from "./activity-log";
import { audit } from "./audit";
import { canUseGoal } from "./shared-goals";
import { syncTaskReminders } from "./reminders";

export class TaskError extends Error {
  constructor(
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

export class ConflictError extends Error {
  constructor(public conflicts: { label: string; start: Date; end: Date }[]) {
    super("This time overlaps other scheduled items.");
  }
}

type Prefs = s.Preferences;

const OPEN: TaskStatus[] = ["todo", "in_progress", "blocked"];

/** Overlap check against other open scheduled tasks and recurring commitments. */
export async function findScheduleConflicts(
  ex: Executor,
  userId: string,
  tz: string,
  candidate: { id?: string; start: Date; end: Date },
): Promise<Interval[]> {
  const others = await ex
    .select({ id: s.tasks.id, title: s.tasks.title, start: s.tasks.scheduledStart, end: s.tasks.scheduledEnd })
    .from(s.tasks)
    .where(
      and(
        eq(s.tasks.userId, userId),
        inArray(s.tasks.status, OPEN),
        isNotNull(s.tasks.scheduledStart),
        isNotNull(s.tasks.scheduledEnd),
        lt(s.tasks.scheduledStart, candidate.end),
        sql`${s.tasks.scheduledEnd} > ${candidate.start}`,
        candidate.id ? ne(s.tasks.id, candidate.id) : undefined,
      ),
    );
  const commitments = await ex.select().from(s.schedules).where(eq(s.schedules.userId, userId));
  const days = new Set([instantToLocal(candidate.start, tz).date, instantToLocal(new Date(candidate.end.getTime() - 1), tz).date]);
  const busy: Interval[] = [
    ...others.map((o) => ({ id: o.id, label: o.title, start: o.start!, end: o.end!, kind: "task" as const })),
    ...[...days].flatMap((d) => commitmentsOn(d, tz, commitments)),
  ];
  return findConflicts({ id: candidate.id ?? "new", label: "", start: candidate.start, end: candidate.end }, busy);
}

async function assertLinks(ex: Executor, userId: string, input: { goalId: string | null; milestoneId: string | null; parentTaskId: string | null }) {
  // Your own goals, or shared goals you actively take part in.
  if (input.goalId && !(await canUseGoal(ex, userId, input.goalId))) throw new TaskError("Linked goal not found.", "goalId");
  if (input.milestoneId) {
    const [m] = await ex
      .select({ goalId: s.goalMilestones.goalId })
      .from(s.goalMilestones)
      .where(eq(s.goalMilestones.id, input.milestoneId));
    if (!m || !(await canUseGoal(ex, userId, m.goalId))) throw new TaskError("Linked milestone not found.", "milestoneId");
    if (input.goalId && m.goalId !== input.goalId) throw new TaskError("That milestone belongs to a different goal.", "milestoneId");
  }
  if (input.parentTaskId) {
    const [p] = await ex.select({ id: s.tasks.id }).from(s.tasks).where(and(eq(s.tasks.id, input.parentTaskId), eq(s.tasks.userId, userId)));
    if (!p) throw new TaskError("Parent task not found.", "parentTaskId");
  }
}

function scheduleFrom(input: TaskInput, tz: string) {
  const scheduledStart = parseLocalDateTime(input.scheduledStart, tz);
  const minutes = input.durationMinutes ?? input.estimatedMinutes ?? null;
  const scheduledEnd = scheduledStart && minutes ? new Date(scheduledStart.getTime() + minutes * 60_000) : null;
  return { scheduledStart, scheduledEnd, dueAt: parseLocalDateTime(input.dueAt, tz) };
}

const fmtConflicts = (c: Interval[], tz: string) => c.map((x) => ({ label: x.label, start: x.start, end: x.end, tz }));

async function upsertRule(ex: Executor, userId: string, input: TaskInput, tz: string, existingRuleId: string | null) {
  if (input.recurrenceFreq === "none") {
    return null;
  }
  const values = {
    userId,
    freq: input.recurrenceFreq,
    interval: input.recurrenceInterval,
    byWeekday: input.recurrenceFreq === "weekly" && input.recurrenceDays.length ? input.recurrenceDays : null,
    byMonthDay: null,
    startLocal: input.scheduledStart!,
    timezone: tz,
    untilDate: input.recurrenceUntil,
    count: null,
  };
  if (existingRuleId) {
    await ex.update(s.recurringRules).set(values).where(eq(s.recurringRules.id, existingRuleId));
    return existingRuleId;
  }
  const [r] = await ex.insert(s.recurringRules).values(values).returning({ id: s.recurringRules.id });
  return r!.id;
}

export async function createTask(userId: string, prefs: Prefs, input: TaskInput) {
  const tz = prefs.timezone;
  return db().transaction(async (tx) => {
    await assertLinks(tx, userId, input);
    const sched = scheduleFrom(input, tz);
    if (sched.scheduledStart && sched.scheduledEnd && !input.allowOverlap) {
      const conflicts = await findScheduleConflicts(tx, userId, tz, { start: sched.scheduledStart, end: sched.scheduledEnd });
      if (conflicts.length) throw new ConflictError(fmtConflicts(conflicts, tz));
    }
    const ruleId = await upsertRule(tx, userId, input, tz, null);
    const status = statusPatch("todo", input.status);
    const [t] = await tx
      .insert(s.tasks)
      .values({
        userId,
        title: input.title,
        description: input.description,
        notes: input.notes,
        priority: input.priority,
        goalId: input.goalId,
        milestoneId: input.milestoneId,
        parentTaskId: input.parentTaskId,
        estimatedMinutes: input.estimatedMinutes,
        remainingMinutes: input.remainingMinutes,
        allowOverlap: input.allowOverlap,
        recurringRuleId: ruleId,
        ...sched,
        ...status,
      })
      .returning();
    await setTaskTags(tx, userId, t!.id, input.tags);
    await syncTaskReminders(tx, userId, t!, prefs, { startOffset: input.startReminder, deadlineOffset: input.deadlineReminder });
    await audit(tx, userId, "task", t!.id, "task.created", { title: t!.title, scheduledStart: t!.scheduledStart, allowOverlap: input.allowOverlap });
    return t!;
  });
}

export async function quickAddTask(userId: string, prefs: Prefs, input: z.infer<typeof QuickTaskSchema>) {
  return db().transaction((tx) => insertQuickTask(tx, userId, prefs.timezone, input));
}

/** Adds several quick tasks at once (plain-language entry). All or nothing: an overlap adds none. */
export async function quickAddTasks(userId: string, prefs: Prefs, inputs: z.infer<typeof QuickTaskSchema>[]) {
  return db().transaction(async (tx) => {
    const out: s.Task[] = [];
    for (const input of inputs) out.push(await insertQuickTask(tx, userId, prefs.timezone, input, { quick: true, plainLanguage: true }));
    return out;
  });
}

/**
 * Inserts one quick task inside the caller's transaction. Scheduled tasks are checked for overlaps
 * and a ConflictError is thrown instead of double-booking. Used by quick add and by accepted proposals.
 */
export async function insertQuickTask(tx: Executor, userId: string, tz: string, input: z.infer<typeof QuickTaskSchema>, auditData: Record<string, unknown> = { quick: true }) {
  const scheduledStart = input.date && input.time ? localToInstant(input.date, input.time, tz) : null;
  const minutes = input.estimatedMinutes ?? 30;
  if (input.goalId) await assertLinks(tx, userId, { goalId: input.goalId, milestoneId: null, parentTaskId: null });
  if (scheduledStart) {
    const conflicts = await findScheduleConflicts(tx, userId, tz, { start: scheduledStart, end: new Date(scheduledStart.getTime() + minutes * 60_000) });
    if (conflicts.length) throw new ConflictError(fmtConflicts(conflicts, tz));
  }
  const [t] = await tx
    .insert(s.tasks)
    .values({
      userId,
      title: input.title,
      priority: input.priority,
      goalId: input.goalId,
      estimatedMinutes: input.estimatedMinutes,
      scheduledStart,
      scheduledEnd: scheduledStart ? new Date(scheduledStart.getTime() + minutes * 60_000) : null,
      dueAt: !scheduledStart && input.date ? localToInstant(input.date, "23:59", tz) : null,
      allowOverlap: false,
    })
    .returning();
  await audit(tx, userId, "task", t!.id, "task.created", { title: t!.title, ...auditData });
  return t!;
}

export async function updateTask(userId: string, prefs: Prefs, id: string, input: TaskInput) {
  const tz = prefs.timezone;
  return db().transaction(async (tx) => {
    const [existing] = await tx.select().from(s.tasks).where(and(eq(s.tasks.id, id), eq(s.tasks.userId, userId))).for("update");
    if (!existing) throw new TaskError("Task not found.");
    if (input.parentTaskId === id) throw new TaskError("A task cannot be its own subtask.", "parentTaskId");
    await assertLinks(tx, userId, input);
    const sched = scheduleFrom(input, tz);
    if (sched.scheduledStart && sched.scheduledEnd && !input.allowOverlap && input.status !== "done") {
      const conflicts = await findScheduleConflicts(tx, userId, tz, { id, start: sched.scheduledStart, end: sched.scheduledEnd });
      if (conflicts.length) throw new ConflictError(fmtConflicts(conflicts, tz));
    }
    let status;
    try {
      status = statusPatch(existing.status, input.status);
    } catch (err) {
      if (err instanceof TransitionError) throw new TaskError(err.message, "status");
      throw err;
    }
    if (existing.status === input.status) status = { status: existing.status, completedAt: existing.completedAt };
    const ruleId = await upsertRule(tx, userId, input, tz, existing.recurringRuleId);
    const [t] = await tx
      .update(s.tasks)
      .set({
        title: input.title,
        description: input.description,
        notes: input.notes,
        priority: input.priority,
        goalId: input.goalId,
        milestoneId: input.milestoneId,
        parentTaskId: input.parentTaskId,
        estimatedMinutes: input.estimatedMinutes,
        remainingMinutes: input.remainingMinutes,
        allowOverlap: input.allowOverlap,
        recurringRuleId: ruleId,
        // Edited by the person: recalculating a plan no longer replaces it.
        planGenerated: false,
        ...sched,
        ...status,
      })
      .where(eq(s.tasks.id, id))
      .returning();
    const tagChange = await setTaskTags(tx, userId, id, input.tags);
    if (existing.recurringRuleId && !ruleId) {
      await tx.delete(s.recurringRules).where(eq(s.recurringRules.id, existing.recurringRuleId));
    }
    await syncTaskReminders(tx, userId, t!, prefs, { startOffset: input.startReminder, deadlineOffset: input.deadlineReminder });
    const changed: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of ["title", "status", "priority", "goalId", "scheduledStart", "dueAt", "estimatedMinutes"] as const) {
      const a = existing[k] instanceof Date ? (existing[k] as Date).toISOString() : existing[k];
      const b = t![k] instanceof Date ? (t![k] as Date).toISOString() : t![k];
      if (a !== b) changed[k] = { from: a, to: b };
    }
    if (tagChange) changed.tags = tagChange;
    if (Object.keys(changed).length) await audit(tx, userId, "task", id, "task.updated", changed);
    return t!;
  });
}

export async function setTaskStatus(userId: string, prefs: Prefs, id: string, to: TaskStatus) {
  return db().transaction(async (tx) => {
    // The task comes with the titles of unfinished tasks it depends on, in the same round trip.
    // ("tasks"."id" is written out: drizzle leaves single-table columns unqualified.)
    const [row] = await tx
      .select({
        task: s.tasks,
        openDeps: sql<string[]>`coalesce((select array_agg(d.title) from ${s.taskDependencies} td join ${s.tasks} d on d.id = td.depends_on_task_id where td.task_id = "tasks"."id" and d.status <> 'done'), '{}')`,
      })
      .from(s.tasks)
      .where(and(eq(s.tasks.id, id), eq(s.tasks.userId, userId)))
      .for("update");
    if (!row) throw new TaskError("Task not found.");
    const t = row.task;
    let patch;
    try {
      patch = statusPatch(t.status, to);
    } catch (err) {
      if (err instanceof TransitionError) throw new TaskError(err.message);
      throw err;
    }
    if (t.status === to) return t;
    if (to === "done" && row.openDeps.length) {
      throw new TaskError(`Finish ${row.openDeps.map((title) => `“${title}”`).join(", ")} first, or remove the dependency.`);
    }
    const [u] = await tx.update(s.tasks).set({ ...patch, completedBy: null }).where(eq(s.tasks.id, id)).returning();
    await syncTaskReminders(tx, userId, u!, prefs, undefined);
    await syncJointSiblings(tx, u!, userId);
    await taskStatusActivity(tx, u!, userId, t.status === "done");
    await audit(tx, userId, "task", id, "task.status", { from: t.status, to });
    return u!;
  });
}

/** Drag-and-drop reschedule: keeps duration; refuses overlaps unless approved. */
export async function rescheduleTask(userId: string, prefs: Prefs, id: string, start: Date | null, allowOverlap = false) {
  const tz = prefs.timezone;
  return db().transaction(async (tx) => {
    const [t] = await tx.select().from(s.tasks).where(and(eq(s.tasks.id, id), eq(s.tasks.userId, userId))).for("update");
    if (!t) throw new TaskError("Task not found.");
    const minutes = t.scheduledStart && t.scheduledEnd ? (t.scheduledEnd.getTime() - t.scheduledStart.getTime()) / 60_000 : (t.estimatedMinutes ?? 30);
    const end = start ? new Date(start.getTime() + minutes * 60_000) : null;
    if (start && end && !allowOverlap && !t.allowOverlap) {
      const conflicts = await findScheduleConflicts(tx, userId, tz, { id, start, end });
      if (conflicts.length) throw new ConflictError(fmtConflicts(conflicts, tz));
    }
    const [u] = await tx
      .update(s.tasks)
      .set({ scheduledStart: start, scheduledEnd: end, allowOverlap: allowOverlap || t.allowOverlap })
      .where(eq(s.tasks.id, id))
      .returning();
    await syncTaskReminders(tx, userId, u!, prefs, undefined);
    await audit(tx, userId, "task", id, "task.rescheduled", {
      from: t.scheduledStart?.toISOString() ?? null,
      to: start?.toISOString() ?? null,
      allowOverlap,
    });
    return u!;
  });
}

/** Move unfinished tasks to another day without losing their history. */
/**
 * Moves one open task to a new day (and optionally a new start time) inside the caller's
 * transaction, for accepted day plans and reschedules. `expected` is what the task looked like
 * when the move was proposed: if it has changed since, the move is refused rather than guessed.
 * Never changes a deadline and never double-books: overlaps throw ConflictError.
 */
export async function moveTaskInTx(
  tx: Executor,
  userId: string,
  prefs: Prefs,
  move: { taskId: string; toDate: string; toTime: string | null; expected: { start: string | null; due: string | null } },
) {
  const tz = prefs.timezone;
  const [t] = await tx.select().from(s.tasks).where(and(eq(s.tasks.id, move.taskId), eq(s.tasks.userId, userId))).for("update");
  if (!t) throw new TaskError("A task in this plan no longer exists.");
  if (!OPEN.includes(t.status)) throw new TaskError(`“${t.title}” is already ${t.status === "done" ? "done" : t.status}.`);
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  if (iso(t.scheduledStart) !== move.expected.start || iso(t.dueAt) !== move.expected.due)
    throw new TaskError(`“${t.title}” changed after this was proposed. Dismiss it and ask again.`);
  const minutes = t.scheduledStart && t.scheduledEnd ? (t.scheduledEnd.getTime() - t.scheduledStart.getTime()) / 60_000 : (t.estimatedMinutes ?? 30);
  const time = move.toTime ?? (t.scheduledStart ? instantToLocal(t.scheduledStart, tz).time : null);
  if (!time) throw new TaskError(`“${t.title}” needs a start time to be planned on ${move.toDate}.`);
  const start = localToInstant(move.toDate, time, tz);
  const end = new Date(start.getTime() + minutes * 60_000);
  if (t.dueAt && start >= t.dueAt) throw new TaskError(`“${t.title}” would start after its deadline.`);
  if (!t.allowOverlap) {
    const conflicts = await findScheduleConflicts(tx, userId, tz, { id: t.id, start, end });
    if (conflicts.length) throw new ConflictError(fmtConflicts(conflicts, tz));
  }
  const laterDay = t.scheduledStart ? instantToLocal(t.scheduledStart, tz).date < move.toDate : false;
  const [u] = await tx
    .update(s.tasks)
    .set({ scheduledStart: start, scheduledEnd: end, carryOverCount: laterDay ? t.carryOverCount + 1 : t.carryOverCount })
    .where(eq(s.tasks.id, t.id))
    .returning();
  await syncTaskReminders(tx, userId, u!, prefs, undefined);
  await audit(tx, userId, "task", t.id, "task.rescheduled", { from: iso(t.scheduledStart), to: start.toISOString(), viaSuggestion: true });
  return u!;
}

export async function carryOverTasks(userId: string, prefs: Prefs, ids: string[], targetDate: string) {
  const tz = prefs.timezone;
  return db().transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(s.tasks)
      .where(and(eq(s.tasks.userId, userId), inArray(s.tasks.id, ids), ne(s.tasks.status, "done")))
      .for("update");
    for (const t of rows) {
      const patch = carryOverPatch(t, targetDate, tz, { moveDue: false });
      await tx.update(s.tasks).set(patch).where(eq(s.tasks.id, t.id));
      await syncTaskReminders(tx, userId, { ...t, ...patch }, prefs, undefined);
      await audit(tx, userId, "task", t.id, "task.carried_over", {
        from: (t.scheduledStart ?? t.dueAt)?.toISOString() ?? null,
        toDate: targetDate,
        count: patch.carryOverCount,
      });
    }
    return rows.length;
  });
}

export async function deleteTask(userId: string, id: string) {
  await db().transaction(async (tx) => {
    const [t] = await tx.delete(s.tasks).where(and(eq(s.tasks.id, id), eq(s.tasks.userId, userId))).returning();
    if (t?.recurringRuleId) await tx.delete(s.recurringRules).where(eq(s.recurringRules.id, t.recurringRuleId));
  });
}

// ---- tags

/** Creates any missing tags in the person's vocabulary (shared with notes) and returns name → id. */
async function ensureTags(ex: Executor, userId: string, names: string[]) {
  if (!names.length) return new Map<string, string>();
  await ex
    .insert(s.tags)
    .values(names.map((name) => ({ userId, name })))
    .onConflictDoNothing();
  const rows = await ex.select({ id: s.tags.id, name: s.tags.name }).from(s.tags).where(and(eq(s.tags.userId, userId), inArray(s.tags.name, names)));
  return new Map(rows.map((r) => [r.name, r.id]));
}

async function currentTags(ex: Executor, taskId: string) {
  const rows = await ex
    .select({ name: s.tags.name })
    .from(s.taskTags)
    .innerJoin(s.tags, eq(s.tags.id, s.taskTags.tagId))
    .where(eq(s.taskTags.taskId, taskId));
  return rows.map((r) => r.name).sort();
}

/** Replaces a task's tags. Returns the change for the history, or null if nothing changed. */
export async function setTaskTags(ex: Executor, userId: string, taskId: string, names: string[]) {
  const before = await currentTags(ex, taskId);
  const after = [...new Set(names)].sort();
  if (before.join("\u0000") === after.join("\u0000")) return null;
  await ex.delete(s.taskTags).where(eq(s.taskTags.taskId, taskId));
  const ids = await ensureTags(ex, userId, after);
  if (ids.size) await ex.insert(s.taskTags).values([...ids.values()].map((tagId) => ({ taskId, tagId })));
  return { from: before, to: after };
}

/** Tags for many tasks at once, sorted by name. */
export async function tagsForTasks(taskIds: string[], ex: Executor = db()) {
  const out = new Map<string, string[]>();
  if (!taskIds.length) return out;
  const rows = await ex
    .select({ taskId: s.taskTags.taskId, name: s.tags.name })
    .from(s.taskTags)
    .innerJoin(s.tags, eq(s.tags.id, s.taskTags.tagId))
    .where(inArray(s.taskTags.taskId, taskIds))
    .orderBy(asc(s.tags.name));
  for (const r of rows) out.set(r.taskId, [...(out.get(r.taskId) ?? []), r.name]);
  return out;
}

/** Tags used on at least one task, most used first. */
export async function listTaskTags(userId: string) {
  return db()
    .select({ name: s.tags.name, count: sql<number>`count(${s.taskTags.taskId})::int` })
    .from(s.tags)
    .innerJoin(s.taskTags, eq(s.taskTags.tagId, s.tags.id))
    .where(eq(s.tags.userId, userId))
    .groupBy(s.tags.name)
    .orderBy(desc(sql`count(${s.taskTags.taskId})`), asc(s.tags.name));
}

// ---- bulk edit and duplicate

export type BulkResult = { updated: number; skipped: { title: string; reason: string }[] };

/**
 * Applies one change to many tasks in a single transaction. A task the change cannot apply to
 * (for example "done" while it is still blocked by an open task) is skipped and reported,
 * and the others still change.
 */
export async function bulkUpdateTasks(userId: string, prefs: Prefs, input: BulkTaskInput): Promise<BulkResult> {
  return db().transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(s.tasks)
      .where(and(eq(s.tasks.userId, userId), inArray(s.tasks.id, input.ids)))
      .orderBy(asc(s.tasks.createdAt))
      .for("update");
    if (input.goalId) await assertLinks(tx, userId, { goalId: input.goalId, milestoneId: null, parentTaskId: null });
    const selected = new Set(rows.map((r) => r.id));
    const blockers =
      input.status === "done" && rows.length
        ? await tx
            .select({ taskId: s.taskDependencies.taskId, depId: s.tasks.id, title: s.tasks.title })
            .from(s.taskDependencies)
            .innerJoin(s.tasks, eq(s.tasks.id, s.taskDependencies.dependsOnTaskId))
            .where(and(inArray(s.taskDependencies.taskId, [...selected]), ne(s.tasks.status, "done")))
        : [];
    const out: BulkResult = { updated: 0, skipped: [] };
    for (const t of rows) {
      const patch: Partial<s.Task> = {};
      const changed: Record<string, unknown> = {};
      if (input.status && input.status !== t.status) {
        // A blocker that is also selected is being marked done in this same change.
        const open = blockers.filter((b) => b.taskId === t.id && !selected.has(b.depId));
        if (open.length) {
          out.skipped.push({ title: t.title, reason: `blocked by ${open.map((o) => `“${o.title}”`).join(", ")}` });
          continue;
        }
        try {
          Object.assign(patch, statusPatch(t.status, input.status));
        } catch (err) {
          if (err instanceof TransitionError) {
            out.skipped.push({ title: t.title, reason: err.message });
            continue;
          }
          throw err;
        }
        changed.status = { from: t.status, to: input.status };
      }
      if (input.priority && input.priority !== t.priority) {
        patch.priority = input.priority;
        changed.priority = { from: t.priority, to: input.priority };
      }
      if (input.goalId !== undefined && input.goalId !== t.goalId) {
        patch.goalId = input.goalId;
        patch.milestoneId = null;
        changed.goalId = { from: t.goalId, to: input.goalId };
      }
      if (Object.keys(patch).length) {
        if (patch.status) patch.completedBy = null;
        const [u] = await tx.update(s.tasks).set(patch).where(eq(s.tasks.id, t.id)).returning();
        if (patch.status) {
          await syncTaskReminders(tx, userId, u!, prefs, undefined);
          await syncJointSiblings(tx, u!, userId);
          await taskStatusActivity(tx, u!, userId, t.status === "done");
        }
      }
      if (input.addTags?.length || input.removeTags?.length) {
        const before = await currentTags(tx, t.id);
        const remove = new Set(input.removeTags ?? []);
        const tagChange = await setTaskTags(tx, userId, t.id, [...before.filter((n) => !remove.has(n)), ...(input.addTags ?? [])]);
        if (tagChange) changed.tags = tagChange;
      }
      if (Object.keys(changed).length) {
        await audit(tx, userId, "task", t.id, "task.updated", { ...changed, bulk: true });
        out.updated++;
      }
    }
    return out;
  });
}

export async function bulkDeleteTasks(userId: string, ids: string[]) {
  return db().transaction(async (tx) => {
    const rows = await tx.delete(s.tasks).where(and(eq(s.tasks.userId, userId), inArray(s.tasks.id, ids))).returning();
    const rules = rows.map((r) => r.recurringRuleId).filter((r): r is string => Boolean(r));
    if (rules.length) await tx.delete(s.recurringRules).where(inArray(s.recurringRules.id, rules));
    return rows.length;
  });
}

/**
 * Copies a task as a new to-do: title, description, notes, priority, goal, milestone, parent,
 * estimate, deadline, tags and checklist (unticked). The start time, repeat rule, logged time and
 * history are not copied, so the copy never double-books the original.
 */
export async function duplicateTask(userId: string, prefs: Prefs, id: string) {
  return db().transaction(async (tx) => {
    const [t] = await tx.select().from(s.tasks).where(and(eq(s.tasks.id, id), eq(s.tasks.userId, userId)));
    if (!t) throw new TaskError("Task not found.");
    const suffix = " (copy)";
    const [copy] = await tx
      .insert(s.tasks)
      .values({
        userId,
        title: t.title.slice(0, 300 - suffix.length) + suffix,
        description: t.description,
        notes: t.notes,
        priority: t.priority,
        goalId: t.goalId,
        milestoneId: t.milestoneId,
        parentTaskId: t.parentTaskId,
        estimatedMinutes: t.estimatedMinutes,
        dueAt: t.dueAt,
        allowOverlap: t.allowOverlap,
      })
      .returning();
    await setTaskTags(tx, userId, copy!.id, await currentTags(tx, t.id));
    const items = await tx.select().from(s.taskChecklistItems).where(eq(s.taskChecklistItems.taskId, t.id)).orderBy(asc(s.taskChecklistItems.sortOrder), asc(s.taskChecklistItems.createdAt));
    if (items.length) await tx.insert(s.taskChecklistItems).values(items.map((c, i) => ({ userId, taskId: copy!.id, title: c.title, sortOrder: i })));
    const dueRem = await tx
      .select({ offset: s.reminders.offsetMinutes })
      .from(s.reminders)
      .where(and(eq(s.reminders.taskId, t.id), eq(s.reminders.kind, "deadline")));
    await syncTaskReminders(tx, userId, copy!, prefs, { startOffset: null, deadlineOffset: dueRem[0]?.offset ?? null });
    await audit(tx, userId, "task", copy!.id, "task.created", { title: copy!.title, duplicateOf: t.id });
    return copy!;
  });
}

// ---- joint tasks (shared goals)

/**
 * A joint task done by "any" of its people is one piece of work: when one person ticks it off
 * (or reopens it), everyone's copy for the same occurrence follows. The others' copies record who
 * did it, so each person's contribution counts only what they finished themselves.
 */
export async function syncJointSiblings(tx: Executor, t: s.Task, actorId: string) {
  if (!t.jointId || t.jointMode !== "any") return;
  const done = t.status === "done";
  const siblings = await tx
    .update(s.tasks)
    .set(done ? { status: "done", completedAt: t.completedAt ?? new Date(), completedBy: actorId } : { status: "todo", completedAt: null, completedBy: null })
    .where(
      and(
        eq(s.tasks.jointId, t.jointId),
        ne(s.tasks.id, t.id),
        t.scheduledStart ? eq(s.tasks.scheduledStart, t.scheduledStart) : isNull(s.tasks.scheduledStart),
        done ? ne(s.tasks.status, "done") : eq(s.tasks.status, "done"),
      ),
    )
    .returning();
  for (const sib of siblings) {
    const [prefs] = await tx.select().from(s.userPreferences).where(eq(s.userPreferences.userId, sib.userId));
    if (prefs) await syncTaskReminders(tx, sib.userId, sib, prefs, undefined);
  }
}

// ---- recurring tasks

/**
 * Loads data that includes repeating tasks while their copies for the window are filled in, instead
 * of waiting for that first. Usually nothing is missing, so the first load is used as is; when copies
 * were just created, `load` runs again so they show.
 */
export async function withRepeatsFilledIn<T>(userId: string, from: Date, to: Date, load: () => Promise<T>): Promise<T> {
  const [created, first] = await Promise.all([materializeRecurring(userId, from, to), load()]);
  return created ? load() : first;
}

/**
 * Create concrete instances of recurring tasks for a window (idempotent: the unique index on
 * (recurrence_parent_id, scheduled_start) makes repeated calls safe).
 */
export async function materializeRecurring(userId: string, from: Date, to: Date, goalId?: string) {
  // Each template comes with the start times of its copies already in the window, so when they all
  // exist (the usual case) nothing is written and the page saves a round trip.
  const templates = await db()
    .select({
      t: s.tasks,
      r: s.recurringRules,
      existing: sql<number[]>`(select coalesce(json_agg(floor(extract(epoch from c.scheduled_start) * 1000)), '[]'::json) from ${s.tasks} c where c.recurrence_parent_id = ${s.tasks.id} and c.scheduled_start >= ${from} and c.scheduled_start < ${to})`,
    })
    .from(s.tasks)
    .innerJoin(s.recurringRules, eq(s.recurringRules.id, s.tasks.recurringRuleId))
    .where(and(eq(s.tasks.userId, userId), isNull(s.tasks.recurrenceParentId), goalId ? eq(s.tasks.goalId, goalId) : undefined));
  // Collect every missing occurrence first and write them in one statement: one database round
  // trip however many repeating tasks there are (this runs on every dashboard, My Day and calendar load).
  const values: (typeof s.tasks.$inferInsert)[] = [];
  for (const { t, r, existing } of templates) {
    if (!t.scheduledStart) continue;
    const have = new Set(existing.map(Number));
    const duration = t.scheduledEnd ? t.scheduledEnd.getTime() - t.scheduledStart.getTime() : (t.estimatedMinutes ?? 30) * 60_000;
    const occ = occurrencesBetween(
      { freq: r.freq, interval: r.interval, byWeekday: r.byWeekday, byMonthDay: r.byMonthDay, startLocal: r.startLocal, timezone: r.timezone, untilDate: r.untilDate, count: r.count },
      from,
      to,
    ).filter((d) => d.getTime() !== t.scheduledStart!.getTime() && !have.has(d.getTime()));
    for (const start of occ) {
      values.push({
        userId,
        title: t.title,
        description: t.description,
        priority: t.priority,
        goalId: t.goalId,
        milestoneId: t.milestoneId,
        estimatedMinutes: t.estimatedMinutes,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + duration),
        allowOverlap: t.allowOverlap,
        recurrenceParentId: t.id,
        assignedBy: t.assignedBy,
        jointId: t.jointId,
        jointMode: t.jointMode,
      });
    }
  }
  let created = 0;
  // Chunked to stay well under Postgres's limit on parameters per statement.
  for (let i = 0; i < values.length; i += 500) {
    const rows = await db().insert(s.tasks).values(values.slice(i, i + 500)).onConflictDoNothing().returning({ id: s.tasks.id });
    created += rows.length;
  }
  return created;
}

// ---- queries

export type TaskFilters = {
  q?: string;
  status?: TaskStatus[];
  priority?: Priority;
  goalId?: string;
  tag?: string;
  view?: "all" | "today" | "overdue" | "unscheduled" | "upcoming" | "completed";
  sort?: "priority" | "due" | "start" | "created";
};

export async function listTasks(userId: string, tz: string, f: TaskFilters = {}, now = new Date()) {
  const conds: (SQL | undefined)[] = [eq(s.tasks.userId, userId)];
  if (f.q) conds.push(or(ilike(s.tasks.title, `%${f.q}%`), ilike(s.tasks.description, `%${f.q}%`)));
  if (f.status?.length) conds.push(inArray(s.tasks.status, f.status));
  if (f.priority) conds.push(eq(s.tasks.priority, f.priority));
  if (f.goalId) conds.push(eq(s.tasks.goalId, f.goalId));
  if (f.tag)
    conds.push(
      sql`exists (select 1 from ${s.taskTags} tt join ${s.tags} tg on tg.id = tt.tag_id where tt.task_id = ${s.tasks.id} and tg.name = ${f.tag})`,
    );
  const today = dayBounds(instantToLocal(now, tz).date, tz);
  switch (f.view) {
    case "today":
      conds.push(
        or(
          and(gte(s.tasks.scheduledStart, today.start), lt(s.tasks.scheduledStart, today.end)),
          and(isNull(s.tasks.scheduledStart), gte(s.tasks.dueAt, today.start), lt(s.tasks.dueAt, today.end)),
        ),
      );
      break;
    case "overdue":
      conds.push(lt(s.tasks.dueAt, now), notInArray(s.tasks.status, ["done", "deferred"]));
      break;
    case "unscheduled":
      conds.push(isNull(s.tasks.scheduledStart), notInArray(s.tasks.status, ["done"]));
      break;
    case "upcoming":
      conds.push(gte(sql`coalesce(${s.tasks.scheduledStart}, ${s.tasks.dueAt})`, today.end), ne(s.tasks.status, "done"));
      break;
    case "completed":
      conds.push(eq(s.tasks.status, "done"));
      break;
  }
  const order =
    f.sort === "due"
      ? [sql`${s.tasks.dueAt} asc nulls last`]
      : f.sort === "start"
        ? [sql`${s.tasks.scheduledStart} asc nulls last`]
        : f.sort === "created"
          ? [desc(s.tasks.createdAt)]
          : f.view === "completed"
            ? [desc(s.tasks.completedAt)]
            : [
                sql`case ${s.tasks.priority} when 'critical' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`,
                sql`coalesce(${s.tasks.scheduledStart}, ${s.tasks.dueAt}) asc nulls last`,
              ];
  // Each task's tags come back in the same query (a subquery), saving a second round trip.
  return db()
    .select({
      task: s.tasks,
      goalTitle: s.goals.title,
      goalCategory: s.goals.category,
      tags: sql<string[]>`coalesce((select array_agg(tg.name order by tg.name) from ${s.taskTags} tt join ${s.tags} tg on tg.id = tt.tag_id where tt.task_id = ${s.tasks.id}), '{}')`,
    })
    .from(s.tasks)
    .leftJoin(s.goals, eq(s.goals.id, s.tasks.goalId))
    .where(and(...conds))
    .orderBy(...order)
    .limit(500);
}

/** Tasks anchored (scheduled, or due if unscheduled) in a time range. */
export async function tasksInRange(userId: string, from: Date, to: Date) {
  return db()
    .select({ task: s.tasks, goalTitle: s.goals.title, goalCategory: s.goals.category })
    .from(s.tasks)
    .leftJoin(s.goals, eq(s.goals.id, s.tasks.goalId))
    .where(
      and(
        eq(s.tasks.userId, userId),
        or(
          and(gte(s.tasks.scheduledStart, from), lt(s.tasks.scheduledStart, to)),
          and(isNull(s.tasks.scheduledStart), gte(s.tasks.dueAt, from), lt(s.tasks.dueAt, to)),
        ),
      ),
    )
    .orderBy(sql`coalesce(${s.tasks.scheduledStart}, ${s.tasks.dueAt}) asc`);
}

export async function getTask(userId: string, id: string) {
  const [row] = await db()
    .select({ task: s.tasks, goal: s.goals, rule: s.recurringRules })
    .from(s.tasks)
    .leftJoin(s.goals, eq(s.goals.id, s.tasks.goalId))
    .leftJoin(s.recurringRules, eq(s.recurringRules.id, s.tasks.recurringRuleId))
    .where(and(eq(s.tasks.id, id), eq(s.tasks.userId, userId)));
  if (!row) return null;
  const [checklist, subtasks, deps, history, reminders, sessions] = await Promise.all([
    db().select().from(s.taskChecklistItems).where(eq(s.taskChecklistItems.taskId, id)).orderBy(asc(s.taskChecklistItems.sortOrder), asc(s.taskChecklistItems.createdAt)),
    db().select().from(s.tasks).where(and(eq(s.tasks.parentTaskId, id), eq(s.tasks.userId, userId))).orderBy(asc(s.tasks.createdAt)),
    db()
      .select({ id: s.tasks.id, title: s.tasks.title, status: s.tasks.status })
      .from(s.taskDependencies)
      .innerJoin(s.tasks, eq(s.tasks.id, s.taskDependencies.dependsOnTaskId))
      .where(and(eq(s.taskDependencies.taskId, id), eq(s.taskDependencies.userId, userId))),
    db()
      .select()
      .from(s.auditEvents)
      .where(and(eq(s.auditEvents.entityType, "task"), eq(s.auditEvents.entityId, id), eq(s.auditEvents.userId, userId)))
      .orderBy(desc(s.auditEvents.createdAt))
      .limit(50),
    db().select().from(s.reminders).where(and(eq(s.reminders.taskId, id), eq(s.reminders.userId, userId))),
    db().select().from(s.workSessions).where(and(eq(s.workSessions.taskId, id), eq(s.workSessions.userId, userId))).orderBy(desc(s.workSessions.startedAt)),
  ]);
  const parent = row.task.parentTaskId
    ? (await db().select({ id: s.tasks.id, title: s.tasks.title }).from(s.tasks).where(eq(s.tasks.id, row.task.parentTaskId)))[0] ?? null
    : null;
  const tags = (await tagsForTasks([id])).get(id) ?? [];
  return { ...row, checklist, subtasks, deps, history, reminders, sessions, parent, tags };
}

// ---- checklist, subtasks and dependencies

export async function addChecklistItem(userId: string, taskId: string, title: string) {
  const [t] = await db().select({ id: s.tasks.id }).from(s.tasks).where(and(eq(s.tasks.id, taskId), eq(s.tasks.userId, userId)));
  if (!t) throw new TaskError("Task not found.");
  const [{ n }] = (await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(s.taskChecklistItems)
    .where(eq(s.taskChecklistItems.taskId, taskId))) as [{ n: number }];
  await db().insert(s.taskChecklistItems).values({ userId, taskId, title, sortOrder: n });
}

export async function toggleChecklistItem(userId: string, id: string, done: boolean) {
  await db().update(s.taskChecklistItems).set({ done }).where(and(eq(s.taskChecklistItems.id, id), eq(s.taskChecklistItems.userId, userId)));
}

export async function deleteChecklistItem(userId: string, id: string) {
  await db().delete(s.taskChecklistItems).where(and(eq(s.taskChecklistItems.id, id), eq(s.taskChecklistItems.userId, userId)));
}

export async function addDependency(userId: string, taskId: string, dependsOn: string) {
  if (taskId === dependsOn) throw new TaskError("A task cannot depend on itself.");
  const own = await db()
    .select({ id: s.tasks.id })
    .from(s.tasks)
    .where(and(eq(s.tasks.userId, userId), inArray(s.tasks.id, [taskId, dependsOn])));
  if (own.length !== 2) throw new TaskError("Task not found.");
  // Reject if dependsOn already (transitively) depends on taskId.
  const edges = await db().select().from(s.taskDependencies).where(eq(s.taskDependencies.userId, userId));
  const stack = [dependsOn];
  const seen = new Set<string>();
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === taskId) throw new TaskError("That dependency would create a loop.");
    if (seen.has(cur)) continue;
    seen.add(cur);
    stack.push(...edges.filter((e) => e.taskId === cur).map((e) => e.dependsOnTaskId));
  }
  await db().insert(s.taskDependencies).values({ userId, taskId, dependsOnTaskId: dependsOn }).onConflictDoNothing();
}

export async function removeDependency(userId: string, taskId: string, dependsOn: string) {
  await db()
    .delete(s.taskDependencies)
    .where(and(eq(s.taskDependencies.userId, userId), eq(s.taskDependencies.taskId, taskId), eq(s.taskDependencies.dependsOnTaskId, dependsOn)));
}

// ---- helpers for planners

export type LoadInput = {
  id: string;
  title: string;
  status: TaskStatus;
  priority: Priority;
  scheduledStart: Date | null;
  scheduledEnd: Date | null;
  dueAt: Date | null;
  estimatedMinutes: number | null;
  remaining: number;
};

export function toLoadTask(t: s.Task): LoadInput {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    scheduledStart: t.scheduledStart,
    scheduledEnd: t.scheduledEnd,
    dueAt: t.dueAt,
    estimatedMinutes: t.estimatedMinutes,
    remaining: remainingMinutes(t),
  };
}

export function sortByPriority<T extends { priority: Priority; scheduledStart: Date | null; dueAt: Date | null }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity) ||
      (a.scheduledStart?.getTime() ?? Infinity) - (b.scheduledStart?.getTime() ?? Infinity),
  );
}

export function conflictMessage(err: ConflictError, tz: string) {
  return err.conflicts.map((c) => ({ label: c.label, start: formatInstant(c.start, tz, "EEE d LLL HH:mm"), end: formatInstant(c.end, tz, "HH:mm") }));
}
