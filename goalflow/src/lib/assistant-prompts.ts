/**
 * Ready-made requests for the assistant. The chat shows them as buttons, and the MCP server
 * offers them as prompts to outside clients, so both ask for the same thing.
 */
export const ASSISTANT_PROMPTS = {
  plan_my_day: {
    title: "Plan my day",
    text: "Plan my day: look at today's tasks, habits and free time, pick my top three priorities, and propose a schedule. Move what doesn't fit to another day.",
  },
  weekly_review: {
    title: "Weekly check-in",
    text: "Weekly check-in: how did my week go compared with last week? Coach me on what to keep, what to change, and propose moving anything unfinished that still matters.",
  },
  rebalance: {
    title: "Rebalance my week",
    text: "Rebalance my week: find overloaded days in the next two weeks and propose moving tasks to days with room.",
  },
} as const;
export type AssistantPromptId = keyof typeof ASSISTANT_PROMPTS;
