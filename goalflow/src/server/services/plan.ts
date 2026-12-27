import { and, asc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { generateBreakdown, unitFor, type BreakdownInput, type DraftPlan } from "@/lib/domain/breakdown";
import { descendantIds } from "@/lib/domain/hierarchy";
import { dayBounds, localToInstant } from "@/lib/domain/periods";
import { PlanPreferencesSchema, type ItemSchema, type PlanPreferences } from "@/lib/validation/goal";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { audit } from "./audit";
import { cumulativeTop, GoalError, shareCumulativeValue, snapshotGoal } from "./goals";

/**
 * Planned goals: items (e.g. the books of a reading goal), and recalculating a plan from today
 * without losing anything already done.
 */

export type PlanItem = s.Milestone & {
  /** Amount done: the person's own number, or the sum of finished planned tasks for this item. */
  done: number;
  doneSource: "manual" | "tasks";
  finished: boolean;
};

const titleWord = (unit: string) => {
  const w = unitFor(unit || "item", 1);
  return w.charAt(0).toUpperCase() + w.slice(1);
};

async function loadRoot(ex: Executor, userId: string, goalId: string) {
  const [g] = await ex
    .select()
    .from(s.goals)
    .where(and(eq(s.goals.id, goalId), eq(s.goals.userId, userId), eq(s.goals.kind, "personal")));
  if (!g) throw new GoalError("Goal not found.");
  return g;
}

/** Items of a goal with how much of each is done. */
export async function listItems(userId: string, goalId: string, ex: Executor = db()): Promise<PlanItem[]> {
  const [items, sums] = await Promise.all([
    ex
      .select()
      .from(s.goalMilestones)
      .where(and(eq(s.goalMilestones.goalId, goalId), eq(s.goalMilestones.userId, userId), eq(s.goalMilestones.kind, "item")))
      .orderBy(asc(s.goalMilestones.sortOrder), asc(s.goalMilestones.createdAt)),
    ex
      .select({ milestoneId: s.tasks.milestoneId, amount: sql<number>`coalesce(sum(${s.tasks.planAmount}), 0)::float` })
      .from(s.tasks)
      .innerJoin(s.goalMilestones, eq(s.goalMilestones.id, s.tasks.milestoneId))
      .where(and(eq(s.tasks.userId, userId), eq(s.goalMilestones.goalId, goalId), eq(s.tasks.status, "done"), isNotNull(s.tasks.planAmount)))
      .groupBy(s.tasks.milestoneId),
  ]);
  const byItem = new Map(sums.map((x) => [x.milestoneId!, Number(x.amount)]));
  return items.map((m) => ({
    ...m,
    done: m.progressValue ?? byItem.get(m.id) ?? 0,
    doneSource: m.progressValue !== null ? "manual" : "tasks",
    finished: Boolean(m.completedAt),
  }));
}

/** Move the goal's count by `delta` (finishing or reopening an item) and share it down the plan. */
async function bumpCount(tx: Executor, userId: string, goal: s.Goal, delta: number, note: string) {
  const all = await tx.select().from(s.goals).where(eq(s.goals.userId, userId));
  const top = cumulativeTop(all, goal);
  const value = Math.max(top.startValue, top.currentValue + delta);
  await tx.update(s.goals).set({ currentValue: value }).where(eq(s.goals.id, top.id));
  await shareCumulativeValue(tx, all, top, value);
  await snapshotGoal(tx, userId, top.id, "auto", note);
  return value;
}

/**
 * Mark an item finished (or not). Only this moves the goal's count: reaching an item's time or
 * page target never finishes it on its own.
 */
export async function setItemFinished(userId: string, itemId: string, finished: boolean) {
  return db().transaction(async (tx) => {
    const [m] = await tx
      .select()
      .from(s.goalMilestones)
      .where(and(eq(s.goalMilestones.id, itemId), eq(s.goalMilestones.userId, userId), eq(s.goalMilestones.kind, "item")))
      .for("update");
    if (!m) throw new GoalError("Item not found.");
    const goal = await loadRoot(tx, userId, m.goalId);
    if (Boolean(m.completedAt) === finished) return { changed: false, value: goal.currentValue };
    await tx
      .update(s.goalMilestones)
      .set({ completedAt: finished ? new Date() : null })
      .where(eq(s.goalMilestones.id, itemId));
    const value = await bumpCount(tx, userId, goal, finished ? 1 : -1, `${finished ? "Finished" : "Reopened"}: ${m.title}`);
    await audit(tx, userId, "goal", goal.id, finished ? "item.finished" : "item.reopened", { item: m.title });
    return { changed: true, value };
  });
}

export async function addItem(userId: string, goalId: string, input: z.infer<typeof ItemSchema>) {
  return db().transaction(async (tx) => {
    const goal = await loadRoot(tx, userId, goalId);
    if (goal.metricType !== "numeric" || goal.direction !== "increase" || goal.targetValue === null) {
      throw new GoalError("Items can only be added to a goal that counts up to a target.");
    }
    const existing = await tx
      .select({ id: s.goalMilestones.id })
      .from(s.goalMilestones)
      .where(and(eq(s.goalMilestones.goalId, goalId), eq(s.goalMilestones.kind, "item")));
    const room = Math.max(0, goal.targetValue - goal.startValue);
    if (existing.length >= room) throw new GoalError(`This goal is for ${room} ${goal.unit}, and all of them are listed already.`, "title");
    if (input.dueDate && (input.dueDate < goal.startDate || input.dueDate > goal.targetDate)) {
      throw new GoalError(`Pick a date between ${goal.startDate} and ${goal.targetDate}.`, "dueDate");
    }
    const settings = PlanPreferencesSchema.partial().safeParse(goal.planSettings ?? {});
    const [m] = await tx
      .insert(s.goalMilestones)
      .values({
        userId,
        goalId,
        kind: "item",
        title: input.title || `${titleWord(goal.unit)} ${existing.length + 1}`,
        creator: input.creator,
        size: input.size,
        sizeUnit: (settings.success && settings.data.sizeUnit) || "",
        startDate: input.startDate,
        dueDate: input.dueDate,
        datesFixed: Boolean(input.startDate || input.dueDate),
        priority: input.priority,
        sortOrder: existing.length,
      })
      .returning();
    return m!;
  });
}

export async function updateItem(userId: string, itemId: string, input: z.infer<typeof ItemSchema>) {
  const [m] = await db()
    .update(s.goalMilestones)
    .set({
      title: input.title || undefined,
      creator: input.creator,
      size: input.size,
      startDate: input.startDate,
      dueDate: input.dueDate,
      datesFixed: Boolean(input.startDate || input.dueDate),
      priority: input.priority,
    })
    .where(and(eq(s.goalMilestones.id, itemId), eq(s.goalMilestones.userId, userId), eq(s.goalMilestones.kind, "item")))
    .returning();
  if (!m) throw new GoalError("Item not found.");
  return m;
}

/** Record how much of an item is done (e.g. pages read). Null goes back to counting finished tasks. */
export async function setItemProgress(userId: string, itemId: string, progress: number | null) {
  const [m] = await db()
    .update(s.goalMilestones)
    .set({ progressValue: progress })
    .where(and(eq(s.goalMilestones.id, itemId), eq(s.goalMilestones.userId, userId), eq(s.goalMilestones.kind, "item")))
    .returning();
  if (!m) throw new GoalError("Item not found.");
  return m;
}

/** Remove an item. A finished one also comes off the goal's count. Its tasks are kept, unlinked. */
export async function deleteItem(userId: string, itemId: string) {
  await db().transaction(async (tx) => {
    const [m] = await tx
      .delete(s.goalMilestones)
      .where(and(eq(s.goalMilestones.id, itemId), eq(s.goalMilestones.userId, userId), eq(s.goalMilestones.kind, "item")))
      .returning();
    if (!m) throw new GoalError("Item not found.");
    if (m.completedAt) {
      const goal = await loadRoot(tx, userId, m.goalId);
      await bumpCount(tx, userId, goal, -1, `Removed finished item: ${m.title}`);
    }
  });
}

// ---- recalculating

export type RecalcResult = {
  plan: Pick<DraftPlan, "summary" | "warnings" | "scenario" | "workload">;
  updated: number;
  created: number;
  removed: number;
  tasksRemoved: number;
  tasksCreated: number;
  items: number;
  settings: PlanPreferences;
};

class DryRun extends Error {
  constructor(public result: RecalcResult) {
    super("dry run");
  }
}

/**
 * Rebuild a planned goal's remaining breakdown from `today`, with the progress made so far and
 * (optionally) new preferences. Kept as they are: periods that already ended, goals that are not
 * active, finished tasks, tasks the person started or changed, finished items, and items whose
 * dates the person chose. With `dryRun`, nothing is saved and the result shows what would change.
 */
export async function recalculatePlan(
  userId: string,
  goalId: string,
  prefs: Pick<s.Preferences, "workingDays" | "availableHoursPerDay" | "maxDailyHours" | "timezone">,
  today: string,
  changes: Partial<PlanPreferences> = {},
  opts: { dryRun?: boolean } = {},
): Promise<RecalcResult> {
  try {
    return await db().transaction(async (tx) => {
      const root = await loadRoot(tx, userId, goalId);
      if (root.planKey !== "root" || root.metricType !== "numeric" || root.targetValue === null) {
        throw new GoalError("Only goals made with the planner can be recalculated.");
      }
      const settings = PlanPreferencesSchema.parse({ ...(root.planSettings ?? {}), ...changes });
      const items = await listItems(userId, goalId, tx);
      const input: BreakdownInput = {
        title: root.title,
        category: root.category,
        unit: root.unit,
        direction: root.direction,
        startValue: root.startValue,
        targetValue: root.targetValue,
        startDate: root.startDate,
        targetDate: root.targetDate,
        milestones: [],
        sessionMinutes: settings.sessionMinutes,
        dailyAction: settings.dailyAction,
        weeksForMonths: settings.weeksForMonths,
        sizeUnit: settings.sizeUnit,
        activeDays: settings.activeDays,
        finishBy: settings.finishBy && settings.finishBy >= today ? settings.finishBy : null,
        sizePerDay: settings.sizePerDay,
        includeHalves: settings.includeHalves,
        estimatedHours: null,
        currentValue: root.currentValue,
        items: items.map((m) => ({
          key: m.id,
          title: m.title,
          creator: m.creator,
          size: m.size,
          startDate: m.datesFixed && m.startDate && m.startDate >= today ? m.startDate : null,
          endDate: m.datesFixed && m.dueDate && m.dueDate >= today ? m.dueDate : null,
          priority: m.priority,
          done: m.finished,
          progress: m.done,
        })),
      };
      const draft = generateBreakdown(input, prefs, today);

      const all = await tx.select().from(s.goals).where(eq(s.goals.userId, userId));
      const subtree = descendantIds(all, root.id);
      const planned = all.filter((g) => g.id !== root.id && subtree.has(g.id) && g.planKey);
      const byKey = new Map(planned.map((g) => [g.planKey!, g]));
      const idByKey = new Map<string, string>([["root", root.id]]);
      for (const g of planned) idByKey.set(g.planKey!, g.id);

      let updated = 0;
      let created = 0;
      const order = ["year", "half", "quarter", "month", "week"];
      const drafts = draft.goals.filter((g) => g.key !== "root").sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
      for (const d of drafts) {
        const parentId = idByKey.get(d.parentKey ?? "root") ?? root.id;
        const existing = byKey.get(d.key);
        if (existing) {
          if (existing.status !== "active") continue;
          await tx
            .update(s.goals)
            .set({
              parentId,
              title: d.title,
              description: d.description ?? "",
              startDate: existing.startDate < d.startDate ? existing.startDate : d.startDate,
              targetDate: d.targetDate,
              startValue: d.metricType === "numeric" ? d.startValue : existing.startValue,
              targetValue: d.targetValue,
              unit: d.unit,
              estimatedHours: d.estimatedHours || null,
            })
            .where(eq(s.goals.id, existing.id));
          updated++;
        } else {
          const [row] = await tx
            .insert(s.goals)
            .values({
              userId,
              parentId,
              level: d.level,
              title: d.title,
              description: d.description ?? "",
              category: root.category,
              startDate: d.startDate,
              targetDate: d.targetDate,
              metricType: d.metricType ?? "numeric",
              unit: d.unit,
              direction: d.direction,
              startValue: d.startValue,
              targetValue: d.targetValue,
              currentValue: d.metricType === "tasks" ? 0 : root.currentValue,
              estimatedHours: d.estimatedHours || null,
              planKey: d.key,
            })
            .returning({ id: s.goals.id });
          idByKey.set(d.key, row!.id);
          created++;
        }
      }

      // Planned goals that start later and are no longer in the plan (e.g. weeks beyond the new
      // window) go, unless work was already done on them.
      const draftKeys = new Set(drafts.map((d) => d.key));
      const stale = planned.filter((g) => !draftKeys.has(g.planKey!) && g.startDate > today && g.status === "active");
      let removed = 0;
      if (stale.length) {
        const doneOn = await tx
          .select({ goalId: s.tasks.goalId })
          .from(s.tasks)
          .where(and(inArray(s.tasks.goalId, stale.map((g) => g.id)), sql`(${s.tasks.status} = 'done' or ${s.tasks.actualMinutes} > 0 or not ${s.tasks.planGenerated})`));
        const keep = new Set(doneOn.map((x) => x.goalId));
        const hasKids = new Set(all.filter((g) => g.parentId && stale.some((x) => x.id === g.parentId) && !stale.some((x) => x.id === g.id)).map((g) => g.parentId!));
        const gone = stale.filter((g) => !keep.has(g.id) && !hasKids.has(g.id)).map((g) => g.id);
        if (gone.length) {
          await tx.delete(s.tasks).where(and(inArray(s.tasks.goalId, gone), eq(s.tasks.planGenerated, true), eq(s.tasks.status, "todo")));
          await tx.delete(s.goals).where(and(inArray(s.goals.id, gone), eq(s.goals.userId, userId)));
          removed = gone.length;
        }
      }

      // Untouched planned tasks from today on are replaced by the new daily tasks.
      const ids = [...subtree];
      const fromInstant = dayBounds(today, prefs.timezone).start;
      const replaced = await tx
        .delete(s.tasks)
        .where(
          and(
            eq(s.tasks.userId, userId),
            inArray(s.tasks.goalId, ids),
            eq(s.tasks.planGenerated, true),
            eq(s.tasks.status, "todo"),
            eq(s.tasks.actualMinutes, 0),
            gte(s.tasks.dueAt, fromInstant),
          ),
        )
        .returning({ id: s.tasks.id });
      let tasksCreated = 0;
      for (const t of draft.tasks) {
        const gid = idByKey.get(t.goalKey);
        if (!gid) continue;
        await tx.insert(s.tasks).values({
          userId,
          goalId: gid,
          milestoneId: t.itemKey && items.some((m) => m.id === t.itemKey) ? t.itemKey : null,
          title: t.title,
          priority: t.priority,
          estimatedMinutes: t.estimatedMinutes,
          dueAt: localToInstant(t.date, "23:59", prefs.timezone),
          planGenerated: true,
          planAmount: t.amount ?? null,
        });
        tasksCreated++;
      }

      // Open items get their new dates (dates the person chose stay).
      let itemCount = 0;
      for (const it of draft.items) {
        const m = items.find((x) => x.id === it.key);
        if (!m || m.finished || m.datesFixed) continue;
        await tx.update(s.goalMilestones).set({ startDate: it.startDate, dueDate: it.dueDate }).where(eq(s.goalMilestones.id, m.id));
        itemCount++;
      }

      await tx.update(s.goals).set({ planSettings: settings }).where(eq(s.goals.id, root.id));
      const result: RecalcResult = {
        plan: { summary: draft.summary, warnings: draft.warnings, scenario: draft.scenario, workload: draft.workload },
        updated,
        created,
        removed,
        tasksRemoved: replaced.length,
        tasksCreated,
        items: itemCount,
        settings,
      };
      if (opts.dryRun) throw new DryRun(result);
      await audit(tx, userId, "goal", root.id, "plan.recalculated", { updated, created, removed, tasks: tasksCreated });
      return result;
    });
  } catch (err) {
    if (err instanceof DryRun) return err.result;
    throw err;
  }
}
