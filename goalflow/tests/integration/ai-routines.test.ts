import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { setChatEngineForTesting, type ChatEngine } from "@/server/ai/chat";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { addDays, isoWeekday, localToInstant, todayIn } from "@/lib/domain/periods";
import { handleMcpRequest } from "@/server/mcp/server";
import { getPreferences } from "@/server/services/account";
import { RoutineError, runDueAiRoutines, runRoutineNow, updateRoutineSettings } from "@/server/services/ai-routines";
import { sendChatMessage } from "@/server/services/assistant-chat";
import { issueMcpToken, verifyMcpToken } from "@/server/services/mcp-tokens";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterEach(() => setChatEngineForTesting(null));
afterAll(closeDb);

const TODAY = todayIn("UTC");
const at = (time: string, date = TODAY) => localToInstant(date, time, "UTC");
const runsOf = (userId: string) => db().select().from(s.aiRoutineRuns).where(eq(s.aiRoutineRuns.userId, userId));
const suggestionsOf = (userId: string) => db().select().from(s.aiSuggestions).where(eq(s.aiSuggestions.userId, userId));

/** A stand-in for Claude: it reaches GoalFlow only through MCP and proposes one task. */
function fakeAi(seen: { prompts: string[] } = { prompts: [] }): ChatEngine {
  return {
    kind: "ai",
    async run(input) {
      seen.prompts.push(input.text);
      const r = await input.mcp.callTool({ name: "propose_tasks", arguments: { tasks: [{ title: "Deep work block", date: input.today, estimatedMinutes: 60 }] } });
      return { text: r.isError ? `failed: ${JSON.stringify(r.content)}` : "Here's your plan. Nothing changes until you accept it.", source: "ai" };
    },
  };
}

async function userWith(routines: { morning?: boolean; weekly?: boolean; ai?: boolean } = {}) {
  const u = await makeUser();
  await updateRoutineSettings(u.id, { aiEnabled: routines.ai ?? true, aiMorningPlan: routines.morning ?? false, aiWeeklyCheckin: routines.weekly ?? false });
  return u;
}

describe("AI routines", () => {
  it("runs the morning plan once at its time and leaves the plan waiting for Accept", async () => {
    const seen = { prompts: [] as string[] };
    setChatEngineForTesting(fakeAi(seen));
    const u = await userWith({ morning: true }); // plan time defaults to 08:00

    expect(await runDueAiRoutines(at("07:59"))).toBe(0);
    expect(await runDueAiRoutines(at("08:10"))).toBe(1);
    expect(await runDueAiRoutines(at("08:40"))).toBe(0); // already ran today

    const [run] = await runsOf(u.id);
    expect(run).toMatchObject({ routine: "morning_plan", trigger: "schedule", status: "done", source: "ai", localDate: TODAY });
    expect(run!.suggestionIds).toHaveLength(1);
    expect(seen.prompts[0]).toMatch(/^Plan my day/);

    // Only a pending suggestion: no task exists until the person accepts it.
    const [sug] = await suggestionsOf(u.id);
    expect(sug).toMatchObject({ status: "pending", source: "ai" });
    expect(await db().select().from(s.tasks).where(eq(s.tasks.userId, u.id))).toHaveLength(0);

    // Its own conversation, a notification that links to it, and the token is revoked.
    const [conv] = await db().select().from(s.aiConversations).where(eq(s.aiConversations.id, run!.conversationId!));
    expect(conv!.title).toMatch(/^Morning plan · /);
    const [n] = await db().select().from(s.notifications).where(eq(s.notifications.userId, u.id));
    expect(n).toMatchObject({ title: "Your morning plan is ready", url: `/chat?c=${run!.conversationId}` });
    const tokens = await db().select().from(s.mcpTokens).where(eq(s.mcpTokens.userId, u.id));
    expect(tokens.map((t) => t.client)).toEqual(["goalflow-routine"]);
    expect(tokens.every((t) => t.revokedAt)).toBe(true);
  });

  it("doesn't start a morning plan late in the day", async () => {
    setChatEngineForTesting(fakeAi());
    const u = await userWith({ morning: true });
    expect(await runDueAiRoutines(at("15:00"))).toBe(0);
    expect(await runsOf(u.id)).toHaveLength(0);
  });

  it("runs the weekly check-in only on the review day, from the review time", async () => {
    const seen = { prompts: [] as string[] };
    setChatEngineForTesting(fakeAi(seen));
    const u = await userWith({ weekly: true }); // Sunday at 20:00 by default
    let sunday = TODAY;
    while (isoWeekday(sunday) !== 7) sunday = addDays(sunday, 1);
    expect(await runDueAiRoutines(at("20:00", addDays(sunday, -1)))).toBe(0);
    expect(await runDueAiRoutines(at("19:00", sunday))).toBe(0);
    expect(await runDueAiRoutines(at("20:05", sunday))).toBe(1);
    const [run] = await runsOf(u.id);
    expect(run).toMatchObject({ routine: "weekly_checkin", localDate: sunday, status: "done" });
    expect(seen.prompts[0]).toMatch(/^Weekly check-in/);
  });

  it("never runs twice when two schedulers fire at once", async () => {
    setChatEngineForTesting(fakeAi());
    const u = await userWith({ morning: true });
    const [a, b] = await Promise.all([runDueAiRoutines(at("08:30")), runDueAiRoutines(at("08:30"))]);
    expect(a + b).toBe(1);
    expect(await runsOf(u.id)).toHaveLength(1);
  });

  it("uses the built-in assistant when there is no AI key", async () => {
    const u = await userWith({ morning: true });
    expect(await runDueAiRoutines(at("08:30"))).toBe(1);
    const [run] = await runsOf(u.id);
    expect(run).toMatchObject({ status: "done", source: "rules" });
    const tokens = await db().select().from(s.mcpTokens).where(eq(s.mcpTokens.userId, u.id));
    expect(tokens.map((t) => t.client)).toEqual(["goalflow-routine-rules"]);
  });

  it("stops when the AI is turned off", async () => {
    setChatEngineForTesting(fakeAi());
    const u = await userWith({ morning: true, weekly: true, ai: false });
    expect(await runDueAiRoutines(at("08:30"))).toBe(0);
    await expect(runRoutineNow(u.id, "morning_plan", await getPreferences(u.id))).rejects.toThrow(RoutineError);
    expect(await runsOf(u.id)).toHaveLength(0);
  });

  it("can be run by hand without turning the routine on, and doesn't block the scheduled run", async () => {
    setChatEngineForTesting(fakeAi());
    const u = await userWith();
    const run = await runRoutineNow(u.id, "morning_plan", await getPreferences(u.id), at("06:00"));
    expect(run).toMatchObject({ trigger: "manual", status: "done" });
    await updateRoutineSettings(u.id, { aiEnabled: true, aiMorningPlan: true, aiWeeklyCheckin: false });
    expect(await runDueAiRoutines(at("08:30"))).toBe(1);
  });

  it("stops a routine as soon as it is turned off", async () => {
    setChatEngineForTesting(fakeAi());
    const u = await userWith({ morning: true });
    await updateRoutineSettings(u.id, { aiEnabled: true, aiMorningPlan: false, aiWeeklyCheckin: false });
    expect(await runDueAiRoutines(at("08:30"))).toBe(0);
    expect(await suggestionsOf(u.id)).toHaveLength(0);
  });

  it("marks a run that was cut off as failed", async () => {
    const u = await userWith();
    const old = new Date(Date.now() - 60 * 60_000);
    await db().insert(s.aiRoutineRuns).values({ userId: u.id, routine: "morning_plan", localDate: TODAY, startedAt: old });
    await runDueAiRoutines();
    const [row] = await runsOf(u.id);
    expect(row).toMatchObject({ status: "failed" });
  });
});

describe("AI switch", () => {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
  const call = (token: string) =>
    handleMcpRequest(
      new Request("http://x/api/mcp", { method: "POST", body, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` } }),
    );

  it("refuses AI clients and outside apps at /api/mcp while it is off, at once", async () => {
    const u = await userWith();
    const app = await issueMcpToken(u.id, "https://claude.ai/oauth/client.json", ["goalflow.read"]);
    const builtIn = await issueMcpToken(u.id, "goalflow-chat-rules", ["goalflow.read"]);
    expect((await call(app.token)).status).toBe(200);

    await updateRoutineSettings(u.id, { aiEnabled: false, aiMorningPlan: false, aiWeeklyCheckin: false });
    const refused = await call(app.token);
    expect(refused.status).toBe(403);
    expect((await refused.json()).error).toBe("access_denied");
    expect((await verifyMcpToken(app.token))?.aiAllowed).toBe(false);
    // The built-in assistant keeps working.
    expect((await call(builtIn.token)).status).toBe(200);

    await updateRoutineSettings(u.id, { aiEnabled: true, aiMorningPlan: false, aiWeeklyCheckin: false });
    expect((await call(app.token)).status).toBe(200);
  });

  it("makes the chat answer with the built-in assistant and never calls the AI", async () => {
    let called = false;
    setChatEngineForTesting({ kind: "ai", run: async () => ((called = true), { text: "AI", source: "ai" }) });
    const u = await userWith({ ai: false });
    const res = await sendChatMessage(u, await getPreferences(u.id), null, "What's on my plate today?");
    expect(called).toBe(false);
    expect(res.reply.source).toBe("rules");
  });

  it("is on by default with every routine off", async () => {
    const u = await makeUser();
    const p = await getPreferences(u.id);
    expect(p).toMatchObject({ aiEnabled: true, aiMorningPlan: false, aiWeeklyCheckin: false });
  });
});
