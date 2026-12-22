// Shared enumerations used by the database schema, validation and UI.

export const GOAL_LEVELS = ["year", "half", "quarter", "month", "week"] as const;
export type GoalLevel = (typeof GOAL_LEVELS)[number];
export const GOAL_LEVEL_LABEL: Record<GoalLevel, string> = {
  year: "Yearly goal",
  half: "Six-month milestone",
  quarter: "Three-month milestone",
  month: "Monthly goal",
  week: "Weekly goal",
};

export const GOAL_CATEGORIES = [
  "career",
  "education",
  "business",
  "personal",
  "fitness",
  "health",
  "finances",
  "relationships",
  "other",
] as const;
export type GoalCategory = (typeof GOAL_CATEGORIES)[number];

export const GOAL_STATUSES = ["not_started", "active", "on_hold", "completed", "abandoned"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

/** How a goal's progress is measured. */
export const METRIC_TYPES = ["numeric", "milestones", "children", "tasks"] as const;
export type MetricType = (typeof METRIC_TYPES)[number];
export const METRIC_TYPE_LABEL: Record<MetricType, string> = {
  numeric: "Measured value (current vs target)",
  milestones: "Weighted milestones",
  children: "Roll up from child goals",
  tasks: "Linked tasks (weighted by effort)",
};

export const DIRECTIONS = ["increase", "decrease"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const PRIORITIES = ["critical", "high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_RANK: Record<Priority, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export const TASK_STATUSES = ["todo", "in_progress", "done", "blocked", "deferred"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  done: "Done",
  blocked: "Blocked",
  deferred: "Deferred",
};

export const PERIOD_TYPES = ["day", "week", "month", "quarter", "half", "year"] as const;
export type PeriodType = (typeof PERIOD_TYPES)[number];
export const PERIOD_LABEL: Record<PeriodType, string> = {
  day: "Daily",
  week: "Weekly",
  month: "Monthly",
  quarter: "Quarterly",
  half: "Six-month",
  year: "Yearly",
};

export const REMINDER_KINDS = [
  "task_start",
  "deadline",
  "custom",
  "daily_plan",
  "daily_review",
  "weekly_review",
  "monthly_review",
  "quarterly_review",
  "half_review",
  "yearly_review",
  "habit",
] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export const CHANNELS = ["in_app", "push", "email"] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<Channel, string> = { in_app: "In-app", push: "Push / browser", email: "Email" };

export const NOTE_KINDS = ["quick", "journal", "task", "goal", "session", "review", "reflection"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

export const RECURRENCE_FREQS = ["daily", "weekly", "monthly", "yearly"] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number];

/** How often a habit is expected: every day, on chosen weekdays, or a number of times per week. */
export const HABIT_FREQUENCIES = ["daily", "specific_days", "weekly"] as const;
export type HabitFrequency = (typeof HABIT_FREQUENCIES)[number];
export const HABIT_FREQUENCY_LABEL: Record<HabitFrequency, string> = {
  daily: "Every day",
  specific_days: "On specific days",
  weekly: "A number of times per week",
};

/** "build" habits are things to do; "quit" habits are things to avoid (a logged day is a slip). */
export const HABIT_KINDS = ["build", "quit"] as const;
export type HabitKind = (typeof HABIT_KINDS)[number];

/** How a habit is logged: done or not, an amount in the habit's own unit, or minutes. */
export const HABIT_MEASURES = ["check", "amount", "duration"] as const;
export type HabitMeasure = (typeof HABIT_MEASURES)[number];
export const HABIT_MEASURE_LABEL: Record<HabitMeasure, string> = {
  check: "Done or not",
  amount: "An amount (glasses, pages, km…)",
  duration: "Time spent",
};

/** Kinds of saved proposals (see ai_suggestions). Each kind has its own accept handler. */
export const SUGGESTION_KINDS = ["goal_plan", "tasks", "day_plan", "reschedule", "habit_checkin"] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];
export const SUGGESTION_KIND_LABEL: Record<SuggestionKind, string> = {
  goal_plan: "Goal plan",
  tasks: "New tasks",
  day_plan: "Day plan",
  reschedule: "Reschedule",
  habit_checkin: "Habit check-in",
};
export const SUGGESTION_STATUSES = ["pending", "accepted", "dismissed"] as const;
export type SuggestionStatus = (typeof SUGGESTION_STATUSES)[number];

/** Scopes for /api/mcp tokens. Read tools need the first; proposal tools need the second. */
export const MCP_SCOPES = ["goalflow.read", "goalflow.propose"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];
