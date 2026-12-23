import { and, asc, eq } from "drizzle-orm";
import type { TemplateInput } from "@/lib/validation/task";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { audit } from "./audit";
import { setTaskTags, tagsForTasks, TaskError } from "./tasks";

const MAX_TEMPLATES = 100;

function isUniqueViolation(err: unknown) {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

async function assertGoal(ex: Executor, userId: string, goalId: string | null) {
  if (!goalId) return;
  const [g] = await ex.select({ id: s.goals.id }).from(s.goals).where(and(eq(s.goals.id, goalId), eq(s.goals.userId, userId)));
  if (!g) throw new TaskError("Linked goal not found.", "goalId");
}

export async function listTemplates(userId: string) {
  return db()
    .select({ template: s.taskTemplates, goalTitle: s.goals.title })
    .from(s.taskTemplates)
    .leftJoin(s.goals, eq(s.goals.id, s.taskTemplates.goalId))
    .where(eq(s.taskTemplates.userId, userId))
    .orderBy(asc(s.taskTemplates.name));
}

async function insertTemplate(ex: Executor, userId: string, values: Omit<typeof s.taskTemplates.$inferInsert, "userId">) {
  const n = await ex.$count(s.taskTemplates, eq(s.taskTemplates.userId, userId));
  if (n >= MAX_TEMPLATES) throw new TaskError(`You can keep up to ${MAX_TEMPLATES} templates. Delete one first.`);
  try {
    const [t] = await ex.insert(s.taskTemplates).values({ userId, ...values }).returning();
    return t!;
  } catch (err) {
    if (isUniqueViolation(err)) throw new TaskError(`You already have a template called “${values.name}”.`, "name");
    throw err;
  }
}

export async function createTemplate(userId: string, input: TemplateInput) {
  return db().transaction(async (tx) => {
    await assertGoal(tx, userId, input.goalId);
    return insertTemplate(tx, userId, input);
  });
}

export async function updateTemplate(userId: string, id: string, input: TemplateInput) {
  return db().transaction(async (tx) => {
    await assertGoal(tx, userId, input.goalId);
    try {
      const [t] = await tx
        .update(s.taskTemplates)
        .set(input)
        .where(and(eq(s.taskTemplates.id, id), eq(s.taskTemplates.userId, userId)))
        .returning();
      if (!t) throw new TaskError("Template not found.");
      return t;
    } catch (err) {
      if (isUniqueViolation(err)) throw new TaskError(`You already have a template called “${input.name}”.`, "name");
      throw err;
    }
  });
}

export async function deleteTemplate(userId: string, id: string) {
  await db().delete(s.taskTemplates).where(and(eq(s.taskTemplates.id, id), eq(s.taskTemplates.userId, userId)));
}

/** Saves an existing task's reusable fields, tags and checklist as a template. */
export async function templateFromTask(userId: string, taskId: string, name: string) {
  return db().transaction(async (tx) => {
    const [t] = await tx.select().from(s.tasks).where(and(eq(s.tasks.id, taskId), eq(s.tasks.userId, userId)));
    if (!t) throw new TaskError("Task not found.");
    const items = await tx
      .select({ title: s.taskChecklistItems.title })
      .from(s.taskChecklistItems)
      .where(eq(s.taskChecklistItems.taskId, taskId))
      .orderBy(asc(s.taskChecklistItems.sortOrder), asc(s.taskChecklistItems.createdAt));
    const tags = (await tagsForTasks([taskId], tx)).get(taskId) ?? [];
    return insertTemplate(tx, userId, {
      name,
      title: t.title,
      description: t.description,
      priority: t.priority,
      estimatedMinutes: t.estimatedMinutes,
      goalId: t.goalId,
      tags: tags.slice(0, 20),
      checklist: items.map((i) => i.title).slice(0, 50),
    });
  });
}

/** Creates an unscheduled to-do from a template, with its tags and checklist. */
export async function createTaskFromTemplate(userId: string, templateId: string) {
  return db().transaction(async (tx) => {
    const [tpl] = await tx.select().from(s.taskTemplates).where(and(eq(s.taskTemplates.id, templateId), eq(s.taskTemplates.userId, userId)));
    if (!tpl) throw new TaskError("Template not found.");
    const [t] = await tx
      .insert(s.tasks)
      .values({
        userId,
        title: tpl.title,
        description: tpl.description,
        priority: tpl.priority,
        estimatedMinutes: tpl.estimatedMinutes,
        goalId: tpl.goalId,
      })
      .returning();
    await setTaskTags(tx, userId, t!.id, tpl.tags);
    if (tpl.checklist.length) {
      await tx.insert(s.taskChecklistItems).values(tpl.checklist.map((title, i) => ({ userId, taskId: t!.id, title, sortOrder: i })));
    }
    await audit(tx, userId, "task", t!.id, "task.created", { title: t!.title, template: tpl.name });
    return t!;
  });
}
