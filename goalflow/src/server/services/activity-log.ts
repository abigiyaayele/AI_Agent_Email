import { and, eq, ne } from "drizzle-orm";
import type { ActivityKind } from "@/lib/constants";
import type { Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { fanOutActivity, forgetActivity } from "./collab-notify";

/**
 * The write side of a shared goal's activity feed. Callers pass their transaction so the event is
 * saved with the change itself (or not at all). Personal goals have no feed, so nothing is written
 * for them. Kept free of other services so any of them can call it without import cycles.
 */
export async function recordActivity(
  ex: Executor,
  e: { goalId: string | null; actorId: string; kind: ActivityKind; subjectId?: string | null; payload?: Record<string, unknown> },
) {
  if (!e.goalId) return null;
  const [g] = await ex
    .select({ id: s.goals.id })
    .from(s.goals)
    .where(and(eq(s.goals.id, e.goalId), ne(s.goals.kind, "personal")));
  if (!g) return null;
  const [row] = await ex
    .insert(s.goalActivities)
    .values({ goalId: e.goalId, actorId: e.actorId, kind: e.kind, subjectId: e.subjectId ?? null, payload: e.payload ?? {} })
    .returning();
  await fanOutActivity(ex, row!);
  return row!;
}

/**
 * Take back an event that was undone (a task reopened, a milestone unticked), so ticking a box on
 * and off doesn't fill the feed. Its reactions and comments go with it.
 */
export async function removeActivity(ex: Executor, e: { subjectId: string; actorId: string; kind: ActivityKind }) {
  const gone = await ex
    .delete(s.goalActivities)
    .where(and(eq(s.goalActivities.subjectId, e.subjectId), eq(s.goalActivities.actorId, e.actorId), eq(s.goalActivities.kind, e.kind)))
    .returning({ id: s.goalActivities.id });
  await forgetActivity(ex, gone.map((g) => g.id));
}

/** Record or take back a task completion when a task in a shared goal changes status. */
export async function taskStatusActivity(ex: Executor, t: Pick<s.Task, "id" | "goalId" | "title" | "status" | "jointMode">, actorId: string, wasDone: boolean) {
  if (!t.goalId) return;
  const done = t.status === "done";
  if (done && !wasDone) {
    await recordActivity(ex, { goalId: t.goalId, actorId, kind: "task_completed", subjectId: t.id, payload: { title: t.title, joint: t.jointMode } });
  } else if (!done && wasDone) {
    await removeActivity(ex, { subjectId: t.id, actorId, kind: "task_completed" });
  }
}
