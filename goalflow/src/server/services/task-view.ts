import { and, asc, eq, inArray, isNotNull, or } from "drizzle-orm";
import type { TaskItem } from "@/components/tasks/task-list";
import type { GoalOption } from "@/components/tasks/task-form";
import { formatInstant } from "@/lib/domain/periods";
import { isOverdue, toLocalInputValue } from "@/lib/domain/tasks";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import type { SessionRow } from "@/components/tasks/task-detail-client";
import { elapsedMinutes } from "@/lib/domain/timer";

/** Shape a task row for client list components (dates pre-formatted in the user's zone). */
export function toTaskItem(row: { task: s.Task; goalTitle: string | null; tags?: string[] }, tz: string, now = new Date()): TaskItem {
  const t = row.task;
  let when: string | null = null;
  if (t.scheduledStart) {
    when = `${formatInstant(t.scheduledStart, tz, "EEE d LLL, HH:mm")}${t.scheduledEnd ? `–${formatInstant(t.scheduledEnd, tz, "HH:mm")}` : ""}`;
  } else if (t.dueAt) {
    when = `Due ${formatInstant(t.dueAt, tz, "EEE d LLL")}`;
  }
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    goalTitle: row.goalTitle,
    goalId: t.goalId,
    when,
    overdue: isOverdue(t, now),
    estimatedMinutes: t.estimatedMinutes,
    actualMinutes: t.actualMinutes,
    carryOverCount: t.carryOverCount,
    recurring: Boolean(t.recurringRuleId || t.recurrenceParentId),
    tags: row.tags ?? [],
  };
}

/** Open goals (with milestones) for task linking dropdowns: your own goals and shared goals you take part in. */
export async function goalOptions(userId: string): Promise<GoalOption[]> {
  const open = inArray(s.goals.status, ["active", "not_started", "on_hold"]);
  const goals = await db()
    .selectDistinct({ id: s.goals.id, title: s.goals.title, level: s.goals.level, kind: s.goals.kind, startDate: s.goals.startDate, sortOrder: s.goals.sortOrder })
    .from(s.goals)
    .leftJoin(
      s.goalParticipants,
      and(eq(s.goalParticipants.goalId, s.goals.id), eq(s.goalParticipants.userId, userId), eq(s.goalParticipants.status, "active")),
    )
    .where(and(open, or(eq(s.goals.userId, userId), isNotNull(s.goalParticipants.id))))
    .orderBy(asc(s.goals.startDate), asc(s.goals.sortOrder));
  const ids = goals.map((g) => g.id);
  const ms = ids.length
    ? await db()
        .select({ id: s.goalMilestones.id, title: s.goalMilestones.title, goalId: s.goalMilestones.goalId })
        .from(s.goalMilestones)
        .where(inArray(s.goalMilestones.goalId, ids))
    : [];
  return goals.map((g) => ({
    id: g.id,
    title: g.kind === "personal" ? g.title : `${g.title} (shared)`,
    level: g.level,
    milestones: ms.filter((m) => m.goalId === g.id),
  }));
}

export function toSessionRow(w: s.WorkSession, tz: string, taskTitle?: string | null): SessionRow {
  return {
    id: w.id,
    kind: w.kind,
    source: w.source,
    start: toLocalInputValue(w.startedAt, tz),
    end: w.endedAt ? toLocalInputValue(w.endedAt, tz) : "",
    startLabel: formatInstant(w.startedAt, tz, "EEE d LLL HH:mm"),
    endLabel: w.endedAt ? formatInstant(w.endedAt, tz, "HH:mm") : null,
    minutes: elapsedMinutes({ startedAt: w.startedAt, endedAt: w.endedAt, pausedAt: w.pausedAt, pausedMs: w.pausedMs }),
    note: w.note,
    taskId: w.taskId,
    taskTitle,
  };
}
