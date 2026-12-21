import "server-only";
import type { MCPCallToolResultLike } from "@anthropic-ai/sdk/helpers/beta/mcp";
import { todayIn } from "@/lib/domain/periods";
import { chatEngine, rulesChatEngine, type ChatEngine, type McpLike } from "@/server/ai/chat";
import { connectMcp } from "@/server/mcp/client";
import type * as s from "@/server/db/schema";
import { appendMessage, ChatError, createConversation, getConversation } from "./chat";
import { issueMcpToken, revokeMcpToken } from "./mcp-tokens";

const HISTORY = 20;

/**
 * One chat turn. The assistant gets a fresh MCP token for this reply only (read + propose, a few
 * minutes), connects to /api/mcp with it, and the token is revoked as soon as the reply is done.
 */
export async function sendChatMessage(user: { id: string; name: string }, prefs: s.Preferences, conversationId: string | null, text: string) {
  const conv = conversationId ? await getConversation(user.id, conversationId) : null;
  if (conversationId && !conv) throw new ChatError("Conversation not found.");
  const id = conv?.id ?? (await createConversation(user.id, text)).id;
  const history = (conv?.messages ?? []).slice(-HISTORY).map((m) => ({ role: m.role, content: m.content }));
  await appendMessage(user.id, id, { role: "user", content: text });

  let engine: ChatEngine = chatEngine();
  const issued = await issueMcpToken(user.id, engine.kind === "ai" ? "goalflow-chat" : "goalflow-chat-rules", ["goalflow.read", "goalflow.propose"]);
  const client = await connectMcp(issued.token);
  const toolCalls: string[] = [];
  const suggestionIds: string[] = [];
  const mcp: McpLike = {
    listTools: () => client.listTools() as ReturnType<McpLike["listTools"]>,
    async callTool(params) {
      toolCalls.push(params.name);
      const res = (await client.callTool(params)) as MCPCallToolResultLike;
      const sid = (res.structuredContent as { suggestionId?: unknown } | undefined)?.suggestionId;
      if (params.name === "propose_tasks" && !res.isError && typeof sid === "string") suggestionIds.push(sid);
      return res;
    },
  };
  const input = { history, text, today: todayIn(prefs.timezone), timezone: prefs.timezone, name: user.name, mcp };
  let out;
  try {
    try {
      out = await engine.run(input);
    } catch (err) {
      if (engine.kind !== "ai") throw err;
      console.error("[chat] AI engine failed, using built-in assistant", err);
      engine = rulesChatEngine();
      const r = await engine.run(input);
      out = { ...r, text: `The AI service could not be reached, so here is GoalFlow's built-in answer.\n\n${r.text}` };
    }
  } finally {
    await revokeMcpToken(issued.id);
    await client.close().catch(() => undefined);
  }
  const reply = await appendMessage(user.id, id, {
    role: "assistant",
    content: out.text,
    source: out.source,
    toolCalls,
    suggestionIds: [...new Set(suggestionIds)],
    inputTokens: out.inputTokens ?? null,
    outputTokens: out.outputTokens ?? null,
  });
  return { conversationId: id, reply };
}
