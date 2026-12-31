import { createMcpHandler, McpServer, OAuthError, OAuthErrorCode, requireBearerAuth, requireScopes, type AuthInfo } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { McpScope } from "@/lib/constants";
import { getPreferences } from "@/server/services/account";
import { isBuiltInClient, verifyMcpToken, type McpPrincipal } from "@/server/services/mcp-tokens";
import { ASSISTANT_PROMPTS } from "@/lib/assistant-prompts";
import { mcpResource, protectedResourceMetadataUrl } from "@/server/oauth/config";
import * as lt from "./lifestyle-tools";
import * as pt from "./planning-tools";
import * as t from "./tools";

/**
 * GoalFlow's MCP server. Every request is authorized here: the bearer token is checked against
 * the database on each call, and the tools run as the token's owner with the token's scopes.
 * The model only ever reaches GoalFlow through this endpoint; it never gets a database handle.
 */
export const MCP_SERVER_INFO = { name: "goalflow", version: "1.0.0" } as const;

type Principal = McpPrincipal & { authInfo: AuthInfo };

const principalOf = (authInfo?: AuthInfo): McpPrincipal | null => (authInfo?.extra?.principal as McpPrincipal | undefined) ?? null;

const verifier = {
  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const p = await verifyMcpToken(token);
    if (!p) throw new OAuthError(OAuthErrorCode.InvalidToken, "The token is unknown, expired or revoked.");
    // Every GoalFlow access token is minted for this one endpoint, so its audience is this resource.
    return { token, clientId: p.client, scopes: p.scopes, expiresAt: Math.floor(p.expiresAt.getTime() / 1000), resource: new URL(mcpResource()), extra: { principal: p } };
  },
};

let gateFor: { url: string; gate: ReturnType<typeof requireBearerAuth> } | null = null;
/**
 * Bearer check for /api/mcp. A 401 points apps at the protected resource metadata
 * (WWW-Authenticate: Bearer resource_metadata=...), which is how they discover GoalFlow's sign-in.
 */
function gate() {
  const url = protectedResourceMetadataUrl();
  if (gateFor?.url !== url) {
    gateFor = {
      url,
      gate: requireBearerAuth({
        verifier,
        requiredScopes: ["goalflow.read"] satisfies McpScope[],
        resourceMetadataUrl: url,
        expectedResource: new URL(mcpResource()),
      }),
    };
  }
  return gateFor.gate;
}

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
      capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
      instructions:
        "Tools for one person's GoalFlow data: tasks, goals, habits, calendar, reviews, and Lifestyle (money, household and travel). Times are local to the person's time zone. " +
        "You can read freely. You cannot change anything directly: the propose_* tools save suggestions that the person must accept in the app.",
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
  read("list_shared_goals", "Shared and couple goals the person takes part in, with overall progress, pace and their own task counts. Other people's details are not included.", t.NoInput, (c) => t.listSharedGoalsTool(c));
  read("get_goal", "One goal with its parents, children, milestones, tasks and remaining effort.", t.IdInput, t.getGoalTool);
  read("get_calendar", "Workload per day (capacity, planned, overload) and the tasks on each day, for up to 31 days.", t.CalendarInput, t.getCalendarTool);
  read("get_period_review", "Completion, focus time and goal progress for a day, week, month, quarter, half or year, plus the previous period. Journal text is included only if the person allowed it in Settings.", t.ReviewInput, t.getPeriodReviewTool);
  read("list_suggestions", "Suggestions waiting for the person's approval (or other statuses).", t.ListSuggestionsInput, t.listSuggestionsTool);
  read("get_money_summary", "Money & Budgeting this month: income, spending, budget use and categories over or near their limit, top spending, bills due in 14 days, savings goals, and category names.", t.NoInput, (c) => lt.getMoneyTool(c));
  read("get_household", "The person's household: people, chores overdue, due today and in the next 7 days (with who does them), weekly chore minutes per person, open shopping lists and low-stock items.", t.NoInput, (c) => lt.getHouseholdTool(c));
  read("get_travel", "Upcoming and recent trips with countdown, readiness (packed, documents, booked), budget and spending, plus dream destinations.", t.NoInput, (c) => lt.getTravelTool(c));
  read("get_assistant_brief", "GoalFlow's built-in advice: the task to do next and current risks.", t.NoInput, (c) => t.getAssistantBriefTool(c));

  const source = isBuiltInClient(p.client, p.grantId) ? "rules" : "ai";
  const PROPOSE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
  const propose = <S extends z.ZodObject>(name: string, description: string, inputSchema: S, run: (c: t.ToolContext, input: z.infer<S>) => Promise<unknown>) =>
    server.registerTool(
      name,
      {
        description: `${description} This does NOT change anything: it saves a suggestion that the person accepts or dismisses in GoalFlow. Tell them to review it.`,
        inputSchema: inputSchema as z.ZodObject,
        annotations: PROPOSE,
        scopeChallenge: requireScopes("goalflow.read", "goalflow.propose"),
      },
      async (input) => {
        if (!has("goalflow.propose")) return failure("This token may not propose changes.");
        try {
          return json(await run(await ctx(), input as z.infer<S>));
        } catch (err) {
          if (err instanceof t.ToolInputError) return failure(err.message);
          throw err;
        }
      },
    );

  if (has("goalflow.propose")) {
    propose("propose_tasks", "Propose new tasks from what the person described. Returns the suggestion id and warnings such as overlaps.", t.ProposeTasksInput, (c, i) =>
      t.proposeTasks(c, i, source),
    );
    propose(
      "propose_day_plan",
      "Propose a schedule for one day: start times for tasks, tasks to postpone, and up to three priorities. Call with only a date to get GoalFlow's own draft from free time and capacity.",
      pt.DayPlanInput,
      (c, i) => pt.proposeDayPlan(c, i, source),
    );
    propose(
      "propose_reschedule",
      "Propose moving tasks to other days or times. Call with no moves to get GoalFlow's own plan for overloaded days in the next two weeks. Deadlines are never changed.",
      pt.RescheduleInput,
      (c, i) => pt.proposeReschedule(c, i, source),
    );
    propose("propose_expense", "Propose recording an expense or income in Money & Budgeting, for a day that has already happened.", lt.ProposeMoneyInput, (c, i) => lt.proposeMoney(c, i, source));
    propose("propose_chore", "Propose a household chore: once or repeating daily, weekly (on chosen weekdays) or monthly, optionally for one person.", lt.ProposeChoreInput, (c, i) => lt.proposeChore(c, i, source));
    propose("propose_shopping_items", "Propose adding items to a household shopping list (the next open list, a named one, or a new list).", lt.ProposeShoppingInput, (c, i) => lt.proposeShopping(c, i, source));
    propose("propose_budget", "Propose a monthly budget from the person's income: a 50/30/20 (or 70/20/10, 60/20/20) split, and this month's category limits from it.", lt.ProposeBudgetInput, (c, i) => lt.proposeBudget(c, i, source));
    propose("propose_savings_goal", "Propose a savings goal for something they want to buy or do, with the monthly amount needed when there's a date.", lt.ProposeSavingsInput, (c, i) => lt.proposeSavingsGoal(c, i, source));
    propose("propose_chore_schedule", "Propose a weekly cleaning schedule (or a full household routine) from GoalFlow's chore presets, spread over the week and shared fairly. Skips chores they already have.", lt.ProposeChoreScheduleInput, (c, i) => lt.proposeChoreSchedule(c, i, source));
    propose("propose_grocery_list", "Propose a new grocery list for 1 to 4 weeks: staples scaled to the household's size plus anything running low. For specific items use propose_shopping_items.", lt.ProposeGroceryInput, (c, i) => lt.proposeGroceryList(c, i, source));
    propose("propose_trip", "Propose a trip: dates, budget, a starter packing list and a day-by-day plan. Pass plans with real activities for the place when you know them.", lt.ProposeTripInput, (c, i) => lt.proposeTrip(c, i, source));
    propose(
      "propose_habit_checkin",
      "Propose logging a habit for today or a past day: a check-in (or removing one), the day's total for amount or duration habits, or a slip for a habit to quit.",
      pt.HabitCheckinInput, (c, i) =>
      pt.proposeHabitCheckin(c, i, source),
    );
  }

  for (const [name, prompt] of Object.entries(ASSISTANT_PROMPTS)) {
    server.registerPrompt(name, { title: prompt.title, description: prompt.text }, () => ({
      messages: [{ role: "user" as const, content: { type: "text" as const, text: prompt.text } }],
    }));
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
  const auth = await gate()(request);
  if (auth instanceof Response) return auth;
  // The person's AI switch. A 403 (not a 401) so apps don't loop on refreshing a token that is fine.
  if (principalOf(auth)?.aiAllowed === false) {
    return Response.json(
      { error: "access_denied", error_description: "AI access is turned off in GoalFlow. The person can turn it back on in Settings." },
      { status: 403 },
    );
  }
  return handler.fetch(request, { authInfo: auth });
}
