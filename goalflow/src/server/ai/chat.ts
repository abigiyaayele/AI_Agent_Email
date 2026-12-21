import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { mcpTools, type MCPCallToolResultLike, type MCPClientLike } from "@anthropic-ai/sdk/helpers/beta/mcp";
import { env, features } from "@/lib/env";
import { parseTaskText } from "@/lib/domain/nl-task";
import { formatMinutes } from "@/lib/domain/timer";

/**
 * The chat assistant's "brain". It gets an MCP client and nothing else: no database handle and no
 * service functions. Everything it reads or proposes goes through GoalFlow's MCP tools.
 */
export type ChatTurn = { role: "user" | "assistant"; content: string };
export type McpLike = MCPClientLike & { listTools(): Promise<{ tools: Parameters<typeof mcpTools>[0] }> };
export type EngineInput = { history: ChatTurn[]; text: string; today: string; timezone: string; name: string; mcp: McpLike };
export type EngineOutput = { text: string; source: "ai" | "rules"; inputTokens?: number; outputTokens?: number };

export interface ChatEngine {
  readonly kind: "ai" | "rules";
  run(input: EngineInput): Promise<EngineOutput>;
}

export class ChatUnavailableError extends Error {}

const SYSTEM = `You are the assistant inside GoalFlow, a personal planner for tasks, goals and habits. You help one person, {name}.
Today is {today} in their time zone ({tz}). Dates and times from tools are already local.

How you work:
- Read the person's data with the tools before answering questions about it. Never invent tasks, numbers or dates.
- You cannot change anything directly. To add tasks, call propose_tasks: it saves a suggestion that the person accepts or dismisses below your reply. Say plainly that nothing is added until they accept.
- When the person describes things to do in plain language, turn them into concrete tasks with dates, start times only when they gave one, durations, and priority, then propose them in one call.
- Mention any warnings propose_tasks returns, such as overlaps, and suggest a fix.
- Keep replies short and friendly: a few sentences or a short list. Use the person's own words for task titles.`;

class AnthropicChatEngine implements ChatEngine {
  readonly kind = "ai";
  private client: Anthropic;
  constructor(
    apiKey: string,
    private model: string,
  ) {
    this.client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 2 });
  }

  async run(input: EngineInput): Promise<EngineOutput> {
    const { tools } = await input.mcp.listTools();
    const system = SYSTEM.replace("{name}", input.name).replace("{today}", input.today).replace("{tz}", input.timezone);
    const runner = this.client.beta.messages.toolRunner({
      model: this.model,
      max_tokens: 8000,
      max_iterations: 8,
      thread: false,
      system,
      messages: [...input.history.map((m) => ({ role: m.role, content: m.content })), { role: "user" as const, content: input.text }],
      tools: mcpTools(tools, input.mcp),
      output_config: { effort: "medium" },
      // Server-side fallback: if the primary model declines, the API retries on a suitable model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    let inputTokens = 0;
    let outputTokens = 0;
    let last: Awaited<ReturnType<typeof runner.runUntilDone>> | null = null;
    for await (const message of runner) {
      inputTokens += message.usage.input_tokens + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0);
      outputTokens += message.usage.output_tokens;
      last = message;
    }
    if (!last) throw new ChatUnavailableError("The AI did not answer.");
    if (last.stop_reason === "refusal") return { text: "I can't help with that request.", source: "ai", inputTokens, outputTokens };
    const text = last.content
      .filter((b): b is Extract<typeof b, { type: "text" }> => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    const fallback = last.stop_reason === "tool_use" ? "I ran out of steps before finishing. Try asking a narrower question." : "I don't have an answer for that.";
    return { text: text || fallback, source: "ai", inputTokens, outputTokens };
  }
}

// ---------------------------------------------------------------- built-in fallback

const data = (r: MCPCallToolResultLike) => (r.isError ? null : ((r.structuredContent ?? null) as Record<string, any> | null));
const time = (start: string | null) => (start ? start.slice(11, 16) : null);

/**
 * Rule-based assistant used when no AI key is configured. It still reaches GoalFlow only through
 * MCP tools, so it is held to the same authorization and the same propose-then-approve rule.
 */
class RulesChatEngine implements ChatEngine {
  readonly kind = "rules";
  async run({ text, today, mcp }: EngineInput): Promise<EngineOutput> {
    const t = text.toLowerCase();
    const reply = (s: string) => ({ text: s, source: "rules" as const });
    const isQuestion = /\?\s*$/.test(t) || /^(what|which|how|when|show|list|do i|am i|is|are|any)\b/.test(t);

    if (isQuestion && /\b(next|first|focus|start with)\b/.test(t)) {
      const b = data(await mcp.callTool({ name: "get_assistant_brief", arguments: {} }));
      if (!b?.next) return reply("You have no open tasks right now. Tell me what you need to do and I'll propose tasks.");
      const risks = (b.risks as { text: string }[]).slice(0, 3).map((r) => `\n- ${r.text}`).join("");
      return reply(`Do “${b.next.title}” next, because ${b.next.reasons.join(", ")}.${risks ? `\n\nWatch out for:${risks}` : ""}`);
    }
    if (isQuestion && /\bhabits?\b/.test(t)) {
      const h = data(await mcp.callTool({ name: "list_habits", arguments: {} }));
      const due = (h?.habits ?? []).filter((x: any) => x.dueToday && !x.doneToday);
      if (!h?.habits?.length) return reply("You have no active habits yet. You can add some on the Habits page.");
      return reply(due.length ? `Still to do today: ${due.map((x: any) => x.title).join(", ")}.` : "All of today's habits are done. Nice work!");
    }
    if (isQuestion && /\bgoals?\b/.test(t)) {
      const g = data(await mcp.callTool({ name: "list_goals", arguments: {} }));
      const goals = (g?.goals ?? []) as any[];
      if (!goals.length) return reply("You have no active goals yet. Try the goal planner on the Goals page.");
      const behind = goals.filter((x) => ["behind", "at_risk", "overdue"].includes(x.pace));
      const lines = goals.slice(0, 6).map((x) => `\n- ${x.title}: ${x.progressPct}% (expected ${x.expectedPct}%)`);
      return reply(`${behind.length ? `${behind.length} of your goals ${behind.length === 1 ? "is" : "are"} behind pace.` : "Your goals are on pace."}${lines.join("")}`);
    }
    if (isQuestion && /\b(week|review|progress|how did i)\b/.test(t)) {
      const r = data(await mcp.callTool({ name: "get_period_review", arguments: { type: "week" } }));
      if (!r) return reply("I couldn't load this week's review.");
      const m = r.metrics;
      return reply(`This week you completed ${m.completed} of ${m.planned} planned tasks (${Math.round(m.completionRate * 100)}%) and focused for ${formatMinutes(m.focusMinutes)}.`);
    }
    if (isQuestion || /\b(today|my day|schedule|agenda)\b/.test(t)) {
      const d = data(await mcp.callTool({ name: "get_today", arguments: {} }));
      if (!d) return reply("I couldn't load your day.");
      const open = (d.tasks as any[]).filter((x) => x.status !== "done");
      const lines = open.slice(0, 8).map((x) => `\n- ${time(x.start) ? `${time(x.start)} ` : ""}${x.title}`);
      const overdue = d.overdue.length ? `\n\n${d.overdue.length} overdue task${d.overdue.length === 1 ? "" : "s"} also need attention.` : "";
      return reply(
        open.length
          ? `Today you have ${open.length} open task${open.length === 1 ? "" : "s"}, about ${formatMinutes(d.plannedMinutes)} of ${formatMinutes(d.capacityMinutes)} available:${lines.join("")}${overdue}`
          : `Nothing is planned for today yet.${overdue}`,
      );
    }

    const tasks = parseTaskText(text, today);
    if (!tasks.length) return reply("I can show your day, your goals or habits, or turn a sentence like “Tomorrow study for two hours and go to the gym at 6 PM” into tasks.");
    const res = await mcp.callTool({ name: "propose_tasks", arguments: { tasks } });
    const p = data(res);
    if (!p) return reply(`I couldn't save that proposal: ${res.content.map((c) => ("text" in c ? c.text : "")).join(" ")}`);
    const lines = (p.tasks as any[]).map(
      (x) => `\n- ${x.title}${x.date ? ` (${x.date}${x.time ? ` at ${x.time}` : ""})` : ""}${x.estimatedMinutes ? `, ${formatMinutes(x.estimatedMinutes)}` : ""}`,
    );
    const warn = (p.warnings as string[]).length ? `\n\nHeads up:${(p.warnings as string[]).map((w) => `\n- ${w}`).join("")}` : "";
    return reply(`I've drafted ${lines.length} task${lines.length === 1 ? "" : "s"}:${lines.join("")}${warn}\n\nNothing is added until you accept below.`);
  }
}

let override: ChatEngine | null = null;

export function chatEngine(): ChatEngine {
  if (override) return override;
  const e = env();
  if (features().ai) return new AnthropicChatEngine(e.ANTHROPIC_API_KEY!, e.AI_CHAT_MODEL || e.AI_MODEL || "claude-opus-5-5");
  return new RulesChatEngine();
}

export const rulesChatEngine = (): ChatEngine => new RulesChatEngine();

/** For tests: inject a fake engine (it still receives only an MCP client). */
export function setChatEngineForTesting(engine: ChatEngine | null) {
  override = engine;
}
