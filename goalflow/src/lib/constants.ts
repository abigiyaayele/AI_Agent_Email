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
  "faith",
  "other",
] as const;
export type GoalCategory = (typeof GOAL_CATEGORIES)[number];

/** Who a goal belongs to: one person, a group of friends or family, or a couple. */
export const GOAL_KINDS = ["personal", "shared", "couple"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
export const GOAL_KIND_LABEL: Record<GoalKind, string> = {
  personal: "Just me",
  shared: "With friends or family",
  couple: "With my partner",
};

/** Roles in a shared goal. The owner has full control; admins manage people and settings; members contribute. */
export const PARTICIPANT_ROLES = ["owner", "admin", "member"] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];
export const PARTICIPANT_ROLE_LABEL: Record<ParticipantRole, string> = { owner: "Owner", admin: "Admin", member: "Member" };
export const PARTICIPANT_STATUSES = ["active", "left", "removed"] as const;

/** What members of a shared goal see of each other: every task, or only each person's totals. */
/** How a task shared by several people counts as done. */
export const JOINT_MODES = ["all", "any"] as const;
export type JointMode = (typeof JOINT_MODES)[number];
export const JOINT_MODE_LABEL: Record<JointMode, string> = {
  all: "Each of us does it",
  any: "One of us does it",
};

export const GOAL_VISIBILITIES = ["everyone", "summary"] as const;
export type GoalVisibility = (typeof GOAL_VISIBILITIES)[number];
export const GOAL_VISIBILITY_LABEL: Record<GoalVisibility, string> = {
  everyone: "Everyone sees all tasks in this goal",
  summary: "Members see each other's progress totals, not task names",
};

export const INVITE_KINDS = ["direct", "link"] as const;
/** Things that show up in a shared goal's activity feed. */
export const ACTIVITY_KINDS = [
  "task_added",
  "task_completed",
  "milestone_reached",
  "progress_updated",
  "participant_joined",
  "participant_left",
  "goal_completed",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** The fixed set of reactions (kept small so the feed stays light). */
export const REACTION_EMOJIS = ["👏", "❤️", "🔥", "🎉", "💪", "🙌"] as const;
export type ReactionEmoji = (typeof REACTION_EMOJIS)[number];
export const REACTION_LABEL: Record<ReactionEmoji, string> = {
  "👏": "Applause",
  "❤️": "Love",
  "🔥": "On fire",
  "🎉": "Celebrate",
  "💪": "Strong",
  "🙌": "High five",
};
export const COMMENT_MAX = 1000;

/** A milestone is a checkpoint on the way; an objective is a target for one month, optionally owned by one person. */
/** "item": a named piece of a goal, such as one book of a reading goal. */
export const MILESTONE_KINDS = ["milestone", "objective", "item"] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];

/**
 * Collaboration events a person can be told about, and how: straight away, in one daily summary, or
 * not at all. Defaults keep the important things instant and batch the chatty ones.
 */
export const COLLAB_EVENTS = ["invites", "joined", "assigned", "milestone", "goal_completed", "task_completed", "comments", "reactions"] as const;
export type CollabEvent = (typeof COLLAB_EVENTS)[number];
export const COLLAB_FREQUENCIES = ["instant", "digest", "off"] as const;
export type CollabFrequency = (typeof COLLAB_FREQUENCIES)[number];
export const COLLAB_FREQUENCY_LABEL: Record<CollabFrequency, string> = { instant: "Right away", digest: "Daily summary", off: "Off" };
export const COLLAB_EVENT_LABEL: Record<CollabEvent, string> = {
  invites: "Someone invites you to a goal",
  joined: "Someone joins a goal you invited them to",
  assigned: "Someone gives you a task",
  milestone: "A milestone or monthly objective is reached",
  goal_completed: "A goal is completed",
  task_completed: "Someone finishes a task",
  comments: "Comments and cheers",
  reactions: "Reactions to your updates",
};
export const COLLAB_DEFAULTS: Record<CollabEvent, CollabFrequency> = {
  invites: "instant",
  joined: "instant",
  assigned: "instant",
  milestone: "instant",
  goal_completed: "instant",
  task_completed: "digest",
  comments: "digest",
  reactions: "digest",
};
/** Instant collaboration notifications per person per 24 hours; the rest wait for the daily summary. */
export const COLLAB_DAILY_CAP = 10;

export const INVITE_STATUSES = ["pending", "accepted", "declined", "revoked"] as const;
export type InviteStatus = (typeof INVITE_STATUSES)[number];

/** Icons and colours a goal card can use (keys, rendered by the UI). */
export const GOAL_ICONS = ["target", "heart", "piggy-bank", "book", "dumbbell", "briefcase", "graduation-cap", "plane", "home", "sparkles", "code", "sun"] as const;
export type GoalIcon = (typeof GOAL_ICONS)[number];
export const GOAL_COLORS = ["teal", "blue", "violet", "rose", "amber", "green"] as const;
export type GoalColor = (typeof GOAL_COLORS)[number];

/** Limits that keep shared goals small and personal. */
export const MAX_PARTICIPANTS = 50;
export const COUPLE_PARTICIPANTS = 2;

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

/** Emoji people can pick for a habit. */
export const HABIT_EMOJIS = [
  "✨", "💧", "📚", "🏃", "🧘", "💪", "🥗", "😴", "🚶", "✍️", "🎨", "🎸",
  "🧠", "💊", "🦷", "🌱", "🧹", "💰", "📵", "🚭", "☕", "🍎", "🙏", "❤️",
] as const;

/** Colours people can pick for a habit; same names as the `pop-*` classes. */
export const HABIT_COLORS = ["orange", "coral", "pink", "violet", "indigo", "sky", "teal", "green", "sun"] as const;
export type HabitColor = (typeof HABIT_COLORS)[number];

/** When in the day a habit belongs; habits in the same routine are shown and ticked off together. */
export const HABIT_ROUTINES = ["morning", "afternoon", "evening", "anytime"] as const;
export type HabitRoutine = (typeof HABIT_ROUTINES)[number];
export const HABIT_ROUTINE_LABEL: Record<HabitRoutine, { label: string; emoji: string; tone: HabitColor }> = {
  morning: { label: "Morning routine", emoji: "🌅", tone: "sun" },
  afternoon: { label: "Afternoon", emoji: "🌤️", tone: "sky" },
  evening: { label: "Evening routine", emoji: "🌙", tone: "indigo" },
  anytime: { label: "Any time", emoji: "✨", tone: "pink" },
};

/** Up to this many tiles on a yearly vision board. */
export const MAX_VISION_ITEMS = 12;
