import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { addDays, todayIn } from "@/lib/domain/periods";
import { HabitSchema } from "@/lib/validation/habit";
import { setChatEngineForTesting } from "@/server/ai/chat";
import { rateLimit } from "@/server/auth/rate-limit";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { connectMcp } from "@/server/mcp/client";
import { getPreferences } from "@/server/services/account";
import { sendChatMessage } from "@/server/services/assistant-chat";
import { createHabit } from "@/server/services/habits";
import { issueMcpToken } from "@/server/services/mcp-tokens";
import { acceptSuggestion, getSuggestion } from "@/server/services/suggestions";
import { ConflictError, quickAddTask, quickAddTasks, rescheduleTask, TaskError } from "@/server/services/tasks";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterEach(() => setChatEngineForTesting(null));
afterAll(closeDb);

// The next Wednesday at least two days ahead: a working day, inside the planning horizon.
const DAY = (() => {
  let d = addDays(todayIn("UTC"), 2);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 3) d = addDays(d, 1);
  return d;
})();
const NEXT = addDays(DAY, 1);
const parse = (r: { structuredContent?: unknown }) => r.structuredContent as Record<string, any>;
const task = (title: string, over: Partial<{ date: string | null; time: string | null; estimatedMinutes: number | null; priority: "critical" | "high" | "medium" | "low" }> = {}) => ({
  title,
  date: DAY,
  time: null,
  estimatedMinutes: 60,
  goalId: null,
  priority: "medium" as const,
  ...over,
});
const fresh = (id: string) => db().select().from(s.tasks).where(eq(s.tasks.id, id)).then((r) => r[0]!);

async function setup() {
  const u = await makeUser();
  const prefs = await getPreferences(u.id);
  const mcp = await connectMcp((await issueMcpToken(u.id, "test", ["goalflow.read", "goalflow.propose"])).token);
  return { u, prefs, mcp };
}

describe("propose_day_plan", () => {
  it("drafts a schedule into free time and changes nothing until accepted", async () => {
    const { u, prefs, mcp } = await setup();
    const fixed = await quickAddTask(u.id, prefs, task("Standup", { time: "09:00" }));
    const high = await quickAddTask(u.id, prefs, task("Write report", { priority: "high" }));
    const low = await quickAddTask(u.id, prefs, task("Tidy desk", { priority: "low", estimatedMinutes: 30 }));
    const out = parse(await mcp.callTool({ name: "propose_day_plan", arguments: { date: DAY } }));
    expect(out.status).toBe("pending");
    expect(out.moves.map((m: any) => [m.title, m.toTime])).toEqual([
      ["Write report", "10:05"],
      ["Tidy desk", "11:10"],
    ]);
    expect(out.priorities[0]).toBe("Write report");
    expect((await fresh(high.id)).scheduledStart).toBeNull();

    const res = await acceptSuggestion(u.id, out.suggestionId, "UTC");
    expect(res).toMatchObject({ kind: "day_plan", moved: 2 });
    expect((await fresh(high.id)).scheduledStart?.toISOString()).toBe(`${DAY}T10:05:00.000Z`);
    expect((await fresh(low.id)).scheduledStart?.toISOString()).toBe(`${DAY}T11:10:00.000Z`);
    expect((await fresh(fixed.id)).scheduledStart?.toISOString()).toBe(`${DAY}T09:00:00.000Z`);
    await mcp.close();
  });

  it("checks the model's own blocks: deadlines, overlaps and unknown tasks", async () => {
    const { u, prefs, mcp } = await setup();
    const a = await quickAddTask(u.id, prefs, task("Gym", { time: "18:00" }));
    const b = await quickAddTask(u.id, prefs, task("Read"));
    const out = parse(
      await mcp.callTool({
        name: "propose_day_plan",
        arguments: {
          date: DAY,
          blocks: [
            { taskId: b.id, start: "18:30" },
            { taskId: "00000000-0000-4000-8000-000000000000", start: "10:00" },
          ],
          postpone: [{ taskId: b.id, toDate: addDays(DAY, 3) }],
        },
      }),
    );
    expect(out.moves).toHaveLength(1);
    expect(out.warnings.join(" ")).toMatch(/overlaps “Gym”/);
    expect(out.warnings.join(" ")).toMatch(/does not exist/);
    // Accepting it would double-book, so it fails as a whole.
    await expect(acceptSuggestion(u.id, out.suggestionId, "UTC")).rejects.toBeInstanceOf(ConflictError);
    expect((await fresh(b.id)).scheduledStart).toBeNull();
    expect((await fresh(a.id)).scheduledStart?.toISOString()).toBe(`${DAY}T18:00:00.000Z`);
    await mcp.close();
  });
});

describe("propose_reschedule", () => {
  it("moves low-priority work off an overloaded day, keeping its time", async () => {
    const { u, prefs, mcp } = await setup();
    const times = ["09:00", "10:30", "12:00", "13:30", "15:00"];
    const rows = [];
    for (const [i, t] of times.entries()) rows.push(await quickAddTask(u.id, prefs, task(`Task ${i}`, { time: t, priority: i === 4 ? "low" : "high" })));
    const out = parse(await mcp.callTool({ name: "propose_reschedule", arguments: {} }));
    expect(out.status).toBe("pending");
    expect(out.moves).toEqual([expect.objectContaining({ taskId: rows[4]!.id, toDate: NEXT, toTime: "15:00" })]);
    await acceptSuggestion(u.id, out.suggestionId, "UTC");
    expect((await fresh(rows[4]!.id)).scheduledStart?.toISOString()).toBe(`${NEXT}T15:00:00.000Z`);
    await mcp.close();
  });

  it("refuses to apply a move when the task changed after it was proposed", async () => {
    const { u, prefs, mcp } = await setup();
    const a = await quickAddTask(u.id, prefs, task("A", { time: "09:00" }));
    const b = await quickAddTask(u.id, prefs, task("B", { time: "11:00" }));
    const out = parse(
      await mcp.callTool({ name: "propose_reschedule", arguments: { moves: [{ taskId: a.id, toDate: NEXT }, { taskId: b.id, toDate: NEXT }] } }),
    );
    await rescheduleTask(u.id, prefs, b.id, new Date(`${DAY}T14:00:00Z`));
    await expect(acceptSuggestion(u.id, out.suggestionId, "UTC")).rejects.toBeInstanceOf(TaskError);
    // All or nothing: A did not move either.
    expect((await fresh(a.id)).scheduledStart?.toISOString()).toBe(`${DAY}T09:00:00.000Z`);
    expect((await getSuggestion(u.id, out.suggestionId))!.status).toBe("pending");
    await mcp.close();
  });
});

describe("propose_habit_checkin", () => {
  it("checks in only after accept and refuses future days", async () => {
    const { u, prefs, mcp } = await setup();
    const h = await createHabit(u.id, HabitSchema.parse({ title: "Reading", frequency: "daily", startDate: "2026-01-01" }));
    const today = todayIn(prefs.timezone);
    const out = parse(await mcp.callTool({ name: "propose_habit_checkin", arguments: { habitId: h.id } }));
    const checkins = () => db().select().from(s.habitCheckins).where(and(eq(s.habitCheckins.habitId, h.id), eq(s.habitCheckins.date, today)));
    expect(await checkins()).toHaveLength(0);
    await acceptSuggestion(u.id, out.suggestionId, "UTC");
    expect(await checkins()).toHaveLength(1);
    const again = parse(await mcp.callTool({ name: "propose_habit_checkin", arguments: { habitId: h.id } }));
    expect(again.status).toBe("nothing_to_change");
    const future = await mcp.callTool({ name: "propose_habit_checkin", arguments: { habitId: h.id, date: "2099-01-01" } });
    expect(future.isError).toBe(true);
    await mcp.close();
  });
});

describe("privacy", () => {
  it("shares journal text only when the person allows it", async () => {
    const { u, mcp } = await setup();
    const before = parse(await mcp.callTool({ name: "get_period_review", arguments: { type: "week" } }));
    expect(before.journal).toMatch(/Not shared/);
    await db().update(s.userPreferences).set({ aiShareJournal: true }).where(eq(s.userPreferences.userId, u.id));
    const after = parse(await mcp.callTool({ name: "get_period_review", arguments: { type: "week" } }));
    expect(Array.isArray(after.journal)).toBe(true);
    await mcp.close();
  });
});

describe("chat: planner and coach", () => {
  it("the built-in assistant plans the day, coaches the week and checks in habits through MCP", async () => {
    const u = await makeUser();
    const prefs = await getPreferences(u.id);
    await createHabit(u.id, HabitSchema.parse({ title: "Reading", frequency: "daily", startDate: "2026-01-01" }));
    const plan = await sendChatMessage(u, prefs, null, "Plan my day");
    expect(plan.reply.toolCalls).toEqual(["propose_day_plan"]);
    const week = await sendChatMessage(u, prefs, plan.conversationId, "Weekly check-in: how did my week go?");
    expect(week.reply.toolCalls.sort()).toEqual(["get_period_review", "list_goals", "list_habits"]);
    expect(week.reply.content).toMatch(/This week you finished 0 of 0 planned tasks \(0%\)/);
    const habit = await sendChatMessage(u, prefs, plan.conversationId, "I did my reading habit");
    expect(habit.reply.toolCalls).toEqual(["list_habits", "propose_habit_checkin"]);
    expect(habit.reply.suggestionIds).toHaveLength(1);
  });

  it("switches to the built-in assistant after the daily AI limit", async () => {
    const u = await makeUser();
    const prefs = await getPreferences(u.id);
    setChatEngineForTesting({ kind: "ai", run: async () => ({ text: "AI answer", source: "ai" }) });
    for (let i = 0; i < 50; i++) await rateLimit(`ai:day:${u.id}`, 50, 24 * 3600);
    const res = await sendChatMessage(u, prefs, null, "What should I do next?");
    expect(res.reply.source).toBe("rules");
    expect(res.reply.content).toMatch(/today's limit for AI replies/);
  });
});

describe("plain-language quick add", () => {
  it("adds every task or none", async () => {
    const u = await makeUser();
    const prefs = await getPreferences(u.id);
    await quickAddTask(u.id, prefs, task("Meeting", { time: "18:00" }));
    await expect(quickAddTasks(u.id, prefs, [task("Read", { date: null, estimatedMinutes: null }), task("Gym", { time: "18:00" })])).rejects.toBeInstanceOf(ConflictError);
    expect(await db().select().from(s.tasks).where(eq(s.tasks.userId, u.id))).toHaveLength(1);
    await quickAddTasks(u.id, prefs, [task("Read", { date: null, estimatedMinutes: null }), task("Gym", { time: "19:30" })]);
    expect(await db().select().from(s.tasks).where(eq(s.tasks.userId, u.id))).toHaveLength(3);
  });
});

describe("AI review summaries respect the journal setting", () => {
  it("leaves journal text out of the prompt unless allowed", async () => {
    const { setAiProviderForTesting } = await import("@/server/ai/provider");
    const { generateSummary } = await import("@/server/services/reviews");
    const { journalFor } = await import("@/server/services/notes");
    const u = await makeUser();
    const today = todayIn("UTC");
    const j = await journalFor(u.id, today);
    await db().update(s.notes).set({ body: "Secret diary line" }).where(eq(s.notes.id, j.id));
    const prompts: string[] = [];
    setAiProviderForTesting({
      name: "fake",
      async generate(req) {
        prompts.push(req.prompt);
        return req.schema.parse({ summary: "ok", done: [], notDone: [], timeInsight: "", suggestions: [] });
      },
    });
    try {
      await generateSummary(u.id, await getPreferences(u.id), "day", today);
      await db().update(s.userPreferences).set({ aiShareJournal: true }).where(eq(s.userPreferences.userId, u.id));
      await generateSummary(u.id, await getPreferences(u.id), "day", today);
    } finally {
      setAiProviderForTesting(null);
    }
    expect(prompts[0]).not.toContain("Secret diary line");
    expect(prompts[1]).toContain("Secret diary line");
  });
});
