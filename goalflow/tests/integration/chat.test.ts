import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { setChatEngineForTesting, type ChatEngine } from "@/server/ai/chat";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { getPreferences } from "@/server/services/account";
import { sendChatMessage } from "@/server/services/assistant-chat";
import { ChatError, getConversation } from "@/server/services/chat";
import { verifyMcpToken } from "@/server/services/mcp-tokens";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterEach(() => setChatEngineForTesting(null));
afterAll(closeDb);

const tasksOf = (userId: string) => db().select().from(s.tasks).where(eq(s.tasks.userId, userId));

describe("chat assistant", () => {
  it("built-in assistant turns plain text into a pending proposal over MCP", async () => {
    const u = await makeUser();
    const prefs = await getPreferences(u.id);
    const res = await sendChatMessage(u, prefs, null, "Tomorrow I need to study NestJS for two hours, read 20 pages, and go to the gym at 6 PM");
    expect(res.reply.source).toBe("rules");
    expect(res.reply.toolCalls).toEqual(["propose_tasks"]);
    expect(res.reply.suggestionIds).toHaveLength(1);
    expect(res.reply.content).toMatch(/Nothing is added until you accept/);
    expect(await tasksOf(u.id)).toHaveLength(0);
    const conv = await getConversation(u.id, res.conversationId);
    expect(conv!.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    const [sug] = await db().select().from(s.aiSuggestions).where(eq(s.aiSuggestions.id, res.reply.suggestionIds[0]!));
    expect(sug).toMatchObject({ kind: "tasks", status: "pending", source: "rules" });
  });

  it("answers questions with read tools only", async () => {
    const u = await makeUser();
    const prefs = await getPreferences(u.id);
    const res = await sendChatMessage(u, prefs, null, "What's on my plate today?");
    expect(res.reply.toolCalls).toEqual(["get_today"]);
    expect(res.reply.suggestionIds).toEqual([]);
  });

  it("gives the engine only an MCP client, with a token that is revoked after the reply", async () => {
    const u = await makeUser();
    const prefs = await getPreferences(u.id);
    let seenKeys: string[] = [];
    let tokenStillValidDuringTurn = false;
    const fake: ChatEngine = {
      kind: "ai",
      async run(input) {
        seenKeys = Object.keys(input).sort();
        const { tools } = await input.mcp.listTools();
        expect(tools.map((t) => t.name)).toContain("propose_tasks");
        const r = await input.mcp.callTool({ name: "get_today", arguments: {} });
        tokenStillValidDuringTurn = !r.isError;
        return { text: "Here is your day.", source: "ai", inputTokens: 10, outputTokens: 5 };
      },
    };
    setChatEngineForTesting(fake);
    const res = await sendChatMessage(u, prefs, null, "hi");
    expect(seenKeys).toEqual(["history", "mcp", "name", "text", "timezone", "today"]);
    expect(tokenStillValidDuringTurn).toBe(true);
    expect(res.reply).toMatchObject({ source: "ai", inputTokens: 10, outputTokens: 5, toolCalls: ["get_today"] });
    const tokens = await db().select().from(s.mcpTokens).where(eq(s.mcpTokens.userId, u.id));
    expect(tokens).toHaveLength(1);
    expect(tokens[0]!.revokedAt).not.toBeNull();
    expect(tokens[0]!.scopes.sort()).toEqual(["goalflow.propose", "goalflow.read"]);
  });

  it("falls back to the built-in assistant when the AI fails", async () => {
    const u = await makeUser();
    const prefs = await getPreferences(u.id);
    setChatEngineForTesting({ kind: "ai", run: async () => Promise.reject(new Error("network")) });
    const res = await sendChatMessage(u, prefs, null, "Which goals are behind?");
    expect(res.reply.source).toBe("rules");
    expect(res.reply.content).toMatch(/could not be reached/);
  });

  it("keeps conversations private and passes history on later turns", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const prefs = await getPreferences(a.id);
    const first = await sendChatMessage(a, prefs, null, "What should I do next?");
    await expect(sendChatMessage(b, await getPreferences(b.id), first.conversationId, "hello")).rejects.toBeInstanceOf(ChatError);
    expect(await getConversation(b.id, first.conversationId)).toBeNull();
    let history: unknown[] = [];
    setChatEngineForTesting({ kind: "rules", run: async (i) => ((history = i.history), { text: "ok", source: "rules" }) });
    await sendChatMessage(a, prefs, first.conversationId, "thanks");
    expect(history).toHaveLength(2);
  });
});

describe("token check", () => {
  it("rejects malformed tokens cheaply", async () => {
    expect(await verifyMcpToken("x".repeat(500))).toBeNull();
  });
});
