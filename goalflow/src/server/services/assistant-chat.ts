import "server-only";
import type { MCPCallToolResultLike } from "@anthropic-ai/sdk/helpers/beta/mcp";
import { env } from "@/lib/env";
import { todayIn } from "@/lib/domain/periods";
import { rateLimit } from "@/server/auth/rate-limit";
import { chatEngine, rulesChatEngine, type ChatEngine, type McpLike } from "@/server/ai/chat";
import { connectMcp } from "@/server/mcp/client";
import type * as s from "@/server/db/schema";
import { appendMessage, ChatError, createConversation, getConversation } from "./chat";
import { issueMcpToken, revokeMcpToken } from "./mcp-tokens";

const HISTORY = 20;

/** Who is asking: the person in the chat, or one of their AI routines. Routines get their own token client. */
export type AssistantCaller = "chat" | "routine";

/**
 * One chat turn. The assistant gets a fresh MCP token for this reply only (read + propose, a few
 * minutes), connects to /api/mcp with it, and the token is revoked as soon as the reply is done.
 */
export async function sendChatMessage(
  user: { id: string; name: string },
  prefs: s.Preferences,
  conversationId: string | null,
  text: string,
  opts: { caller?: AssistantCaller; title?: string } = {},
) {
  const caller = opts.caller ?? "chat";
  const conv = conversationId ? await getConversation(user.id, conversationId) : null;
  if (conversationId && !conv) throw new ChatError("Conversation not found.");
  const id = conv?.id ?? (await createConversation(user.id, opts.title ?? text)).id;
  const history = (conv?.messages ?? []).slice(-HISTORY).map((m) => ({ role: m.role, content: m.content }));
  await appendMessage(user.id, id, { role: "user", content: text });

  let engine: ChatEngine = chatEngine();
  let capNote = "";
  // The person's AI switch: when it is off, Claude is never called and the built-in assistant answers.
  if (engine.kind === "ai" && !prefs.aiEnabled) engine = rulesChatEngine();
  if (engine.kind === "ai" && !(await rateLimit(`ai:day:${user.id}`, env().AI_DAILY_MESSAGE_LIMIT, 24 * 3600))) {
    engine = rulesChatEngine();
    capNote = "You've reached today's limit for AI replies, so GoalFlow's built-in assistant is answering until tomorrow.\n\n";
  }
  const client = (kind: ChatEngine["kind"]) => `goalflow-${caller}${kind === "ai" ? "" : "-rules"}`;
  let issued = await issueMcpToken(user.id, client(engine.kind), ["goalflow.read", "goalflow.propose"]);
  let mcpClient = await connectMcp(issued.token);
  const toolCalls: string[] = [];
  const suggestionIds: string[] = [];
  const mcp: McpLike = {
    listTools: () => mcpClient.listTools() as ReturnType<McpLike["listTools"]>,
    async callTool(params) {
      toolCalls.push(params.name);
      const res = (await mcpClient.callTool(params)) as MCPCallToolResultLike;
      const sid = (res.structuredContent as { suggestionId?: unknown } | undefined)?.suggestionId;
      if (params.name.startsWith("propose_") && !res.isError && typeof sid === "string") suggestionIds.push(sid);
      return res;
    },
  };
  const input = { history, text, today: todayIn(prefs.timezone), timezone: prefs.timezone, name: user.name, mcp };
  const done = async () => {
    await revokeMcpToken(issued.id);
    await mcpClient.close().catch(() => undefined);
  };
  let out;
  try {
    try {
      out = await engine.run(input);
      if (capNote) out = { ...out, text: capNote + out.text };
    } catch (err) {
      if (engine.kind !== "ai") throw err;
      console.error("[chat] AI engine failed, using built-in assistant", err);
      // The built-in assistant gets its own token, so it still works if the AI was switched off mid-reply.
      await done();
      engine = rulesChatEngine();
      issued = await issueMcpToken(user.id, client("rules"), ["goalflow.read", "goalflow.propose"]);
      mcpClient = await connectMcp(issued.token);
      const r = await engine.run(input);
      out = { ...r, text: `The AI service could not be reached, so here is GoalFlow's built-in answer.\n\n${r.text}` };
    }
  } finally {
    await done();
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
