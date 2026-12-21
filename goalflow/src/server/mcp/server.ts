import { createMcpHandler, McpServer, OAuthError, OAuthErrorCode, requireBearerAuth, requireScopes, type AuthInfo } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { McpScope } from "@/lib/constants";
import { getPreferences } from "@/server/services/account";
import { verifyMcpToken, type McpPrincipal } from "@/server/services/mcp-tokens";
import * as t from "./tools";

/**
 * GoalFlow's MCP server. Every request is authorized here: the bearer token is checked against
 * the database on each call, and the tools run as the token's owner with the token's scopes.
 * The model only ever reaches GoalFlow through this endpoint; it never gets a database handle.
 */
export const MCP_SERVER_INFO = { name: "goalflow", version: "1.0.0" } as const;

type Principal = McpPrincipal & { authInfo: AuthInfo };

const principalOf = (authInfo?: AuthInfo): McpPrincipal | null => (authInfo?.extra?.principal as McpPrincipal | undefined) ?? null;

const gate = requireBearerAuth({
  verifier: {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      const p = await verifyMcpToken(token);
      if (!p) throw new OAuthError(OAuthErrorCode.InvalidToken, "The token is unknown, expired or revoked.");
      return { token, clientId: p.client, scopes: p.scopes, expiresAt: Math.floor(p.expiresAt.getTime() / 1000), extra: { principal: p } };
    },
  },
  requiredScopes: ["goalflow.read"] satisfies McpScope[],
});

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

function json(data: unknown) {
  if (data === null) return { content: [{ type: "text" as const, text: "Not found." }], isError: true };
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> };
}

function failure(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

function buildServer(p: Principal) {
  const server = new McpServer(
    MCP_SERVER_INFO,
    {
      capabilities: { tools: { listChanged: false } },
      instructions:
        "Tools for one person's GoalFlow data: tasks, goals, habits, calendar and reviews. Times are local to the person's time zone. " +
        "You can read freely. You cannot change anything directly: propose_tasks saves a suggestion that the person must accept in the app.",
    },
  );
  const has = (scope: McpScope) => p.scopes.includes(scope);
  const ctx = async (): Promise<t.ToolContext> => ({ userId: p.userId, prefs: await getPreferences(p.userId) });

  const read = <S extends z.ZodObject>(name: string, description: string, inputSchema: S, run: (c: t.ToolContext, input: z.infer<S>) => Promise<unknown>) =>
    server.registerTool(name, { description, inputSchema: inputSchema as z.ZodObject, annotations: READ, scopeChallenge: requireScopes("goalflow.read") }, async (input) =>
      json(await run(await ctx(), input as z.infer<S>)),
    );

  read("get_today", "The person's day: scheduled and due tasks, overdue tasks, habits due, and planned vs available minutes.", t.GetTodayInput, t.getToday);
  read("list_tasks", "List tasks with optional filters (view, status, priority, goal, title search).", t.ListTasksInput, t.listTasksTool);
  read("get_task", "One task with its checklist, subtasks and dependencies. Private notes are not included.", t.IdInput, t.getTaskTool);
  read("list_habits", "Active habits with streaks, this week's progress and 30-day consistency.", t.NoInput, (c) => t.listHabitsTool(c));
  read("list_goals", "Goals with progress, expected progress and pace. Use the ids with get_goal or propose_tasks.", t.ListGoalsInput, t.listGoalsTool);
  read("get_goal", "One goal with its parents, children, milestones, tasks and remaining effort.", t.IdInput, t.getGoalTool);
  read("get_calendar", "Workload per day (capacity, planned, overload) and the tasks on each day, for up to 31 days.", t.CalendarInput, t.getCalendarTool);
  read("get_period_review", "Completion, focus time and goal progress for a day, week, month, quarter, half or year. Journal text is never included.", t.ReviewInput, t.getPeriodReviewTool);
  read("list_suggestions", "Suggestions waiting for the person's approval (or other statuses).", t.ListSuggestionsInput, t.listSuggestionsTool);
  read("get_assistant_brief", "GoalFlow's built-in advice: the task to do next and current risks.", t.NoInput, (c) => t.getAssistantBriefTool(c));

  if (has("goalflow.propose")) {
    server.registerTool(
      "propose_tasks",
      {
        description:
          "Propose new tasks. This does NOT create them: it saves a suggestion the person reviews and accepts or dismisses in GoalFlow. " +
          "Returns the suggestion id and any warnings, such as overlaps. Tell the person to review it.",
        inputSchema: t.ProposeTasksInput,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        scopeChallenge: requireScopes("goalflow.read", "goalflow.propose"),
      },
      async (input: z.infer<typeof t.ProposeTasksInput>) => {
        if (!has("goalflow.propose")) return failure("This token may not propose changes.");
        try {
          return json(await t.proposeTasks(await ctx(), input, p.client === "goalflow-chat-rules" ? "rules" : "ai"));
        } catch (err) {
          if (err instanceof t.ToolInputError) return failure(err.message);
          throw err;
        }
      },
    );
  }
  return server;
}

const handler = createMcpHandler(({ authInfo }) => {
  const p = principalOf(authInfo);
  // The gate below always supplies a principal; refuse to build a server without one.
  if (!p || !authInfo) throw new OAuthError(OAuthErrorCode.InvalidToken, "Missing authorization.");
  return buildServer({ ...p, authInfo });
});

/** The full endpoint: bearer check on every request, then the MCP handler. */
export async function handleMcpRequest(request: Request): Promise<Response> {
  const auth = await gate(request);
  if (auth instanceof Response) return auth;
  return handler.fetch(request, { authInfo: auth });
}
