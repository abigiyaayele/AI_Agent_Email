import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  bigint,
  numeric,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  CHANNELS,
  DIRECTIONS,
  GOAL_CATEGORIES,
  GOAL_COLORS,
  GOAL_ICONS,
  GOAL_KINDS,
  GOAL_LEVELS,
  GOAL_VISIBILITIES,
  INVITE_KINDS,
  INVITE_STATUSES,
  PARTICIPANT_ROLES,
  PARTICIPANT_STATUSES,
  GOAL_STATUSES,
  HABIT_FREQUENCIES,
  HABIT_COLORS,
  HABIT_EMOJIS,
  HABIT_KINDS,
  HABIT_ROUTINES,
  HABIT_MEASURES,
  METRIC_TYPES,
  NOTE_KINDS,
  PERIOD_TYPES,
  PRIORITIES,
  RECURRENCE_FREQS,
  REMINDER_KINDS,
  SUGGESTION_KINDS,
  SUGGESTION_STATUSES,
  TASK_STATUSES,
  ACTIVITY_KINDS,
  REACTION_EMOJIS,
  type JointMode,
  COLLAB_EVENTS,
  COLLAB_FREQUENCIES,
  MILESTONE_KINDS,
  BUDGET_BUCKETS,
  BUDGET_METHODS,
  HABIT_COLORS as LIFESTYLE_COLORS,
  PAYMENT_METHODS,
  REPEAT_UNITS,
  DESTINATION_STATUSES,
  TRIP_ITEM_KINDS,
  SAVINGS_PRIORITIES,
  TXN_KINDS,
  type BudgetBucket,
  CHORE_CATEGORIES,
  HOUSEHOLD_ROLES,
  PRIORITY3,
  SHOP_CATEGORIES,
} from "@/lib/constants";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const goalLevel = pgEnum("goal_level", GOAL_LEVELS);
export const goalCategory = pgEnum("goal_category", GOAL_CATEGORIES);
export const goalStatus = pgEnum("goal_status", GOAL_STATUSES);
export const metricType = pgEnum("metric_type", METRIC_TYPES);
export const direction = pgEnum("metric_direction", DIRECTIONS);
export const priority = pgEnum("priority", PRIORITIES);
export const taskStatus = pgEnum("task_status", TASK_STATUSES);
export const periodType = pgEnum("period_type", PERIOD_TYPES);
export const reminderKind = pgEnum("reminder_kind", REMINDER_KINDS);
export const noteKind = pgEnum("note_kind", NOTE_KINDS);
export const recurrenceFreq = pgEnum("recurrence_freq", RECURRENCE_FREQS);
export const channel = pgEnum("notification_channel", CHANNELS);

// ---------------------------------------------------------------- identity

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull().default(""),
    passwordHash: text("password_hash").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("users_email_lower_idx").on(sql`lower(${t.email})`)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("sessions_token_hash_idx").on(t.tokenHash),
    index("sessions_user_idx").on(t.userId),
  ],
);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull().default(0),
});

export type Commitment = {
  label: string;
  days: number[];
  start: string;
  end: string;
};

export const userPreferences = pgTable("user_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  timezone: text("timezone").notNull().default("UTC"),
  theme: text("theme", { enum: ["system", "light", "dark"] })
    .notNull()
    .default("system"),
  /** 1 = Monday ... 7 = Sunday (ISO). */
  weekStartsOn: integer("week_starts_on").notNull().default(1),
  /** ISO weekdays the user works on. */
  workingDays: integer("working_days")
    .array()
    .notNull()
    .default(sql`'{1,2,3,4,5}'::integer[]`),
  availableHoursPerDay: doublePrecision("available_hours_per_day")
    .notNull()
    .default(4),
  maxDailyHours: doublePrecision("max_daily_hours").notNull().default(8),
  preferredStart: text("preferred_start").notNull().default("09:00"),
  preferredEnd: text("preferred_end").notNull().default("17:00"),
  sleepStart: text("sleep_start").notNull().default("23:00"),
  sleepEnd: text("sleep_end").notNull().default("07:00"),
  personalHoursPerDay: doublePrecision("personal_hours_per_day")
    .notNull()
    .default(3),
  breakMinutes: integer("break_minutes").notNull().default(10),
  bufferMinutes: integer("buffer_minutes").notNull().default(5),
  pomodoroFocusMinutes: integer("pomodoro_focus_minutes").notNull().default(25),
  pomodoroBreakMinutes: integer("pomodoro_break_minutes").notNull().default(5),
  allowParallelTimers: boolean("allow_parallel_timers")
    .notNull()
    .default(false),
  dailyPlanTime: text("daily_plan_time").notNull().default("08:00"),
  dailyReviewTime: text("daily_review_time").notNull().default("20:00"),
  weeklyReviewDay: integer("weekly_review_day").notNull().default(7),
  defaultChannels: channel("default_channels")
    .array()
    .notNull()
    .default(sql`'{in_app,push}'::notification_channel[]`),
  emailReminders: boolean("email_reminders").notNull().default(false),
  /** Send journal and note text to the AI (reviews, assistant). Off by default. */
  aiShareJournal: boolean("ai_share_journal").notNull().default(false),
  /**
   * The AI switch. Off: Claude is never called for this person (chat, reviews, plans), outside apps
   * are refused at /api/mcp, and AI routines stop. The built-in assistant still answers in the app.
   */
  aiEnabled: boolean("ai_enabled").notNull().default(true),
  /** AI routines, each turned on once by the person. Their plans still wait for Accept. */
  aiMorningPlan: boolean("ai_morning_plan").notNull().default(false),
  aiWeeklyCheckin: boolean("ai_weekly_checkin").notNull().default(false),
  onboarded: boolean("onboarded").notNull().default(false),
  updatedAt: updatedAt(),
});

/** Recurring commitments and availability blocks (classes, meetings, gym...). */
export const schedules = pgTable(
  "schedules",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    kind: text("kind", { enum: ["commitment", "focus_block"] })
      .notNull()
      .default("commitment"),
    /** ISO weekdays this block repeats on. */
    days: integer("days").array().notNull(),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("schedules_user_idx").on(t.userId)],
);

export const recurringRules = pgTable("recurring_rules", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  freq: recurrenceFreq("freq").notNull(),
  interval: integer("interval").notNull().default(1),
  /** ISO weekdays for weekly rules. */
  byWeekday: integer("by_weekday").array(),
  byMonthDay: integer("by_month_day"),
  /** Local wall-clock start (date + time) interpreted in `timezone`. */
  startLocal: text("start_local").notNull(),
  timezone: text("timezone").notNull(),
  untilDate: date("until_date"),
  count: integer("count"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- goals

export const goals = pgTable(
  "goals",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => goals.id, {
      onDelete: "set null",
    }),
    level: goalLevel("level").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    category: goalCategory("category").notNull().default("personal"),
    startDate: date("start_date").notNull(),
    targetDate: date("target_date").notNull(),
    metricType: metricType("metric_type").notNull().default("numeric"),
    unit: text("unit").notNull().default(""),
    direction: direction("direction").notNull().default("increase"),
    startValue: doublePrecision("start_value").notNull().default(0),
    targetValue: doublePrecision("target_value"),
    currentValue: doublePrecision("current_value").notNull().default(0),
    priority: priority("priority").notNull().default("medium"),
    status: goalStatus("status").notNull().default("active"),
    estimatedHours: doublePrecision("estimated_hours"),
    /** Contribution weight towards the parent goal's roll-up progress. */
    weight: doublePrecision("weight").notNull().default(1),
    sortOrder: integer("sort_order").notNull().default(0),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** personal (one person), shared (friends or family) or couple. `user_id` is always the owner. */
    kind: text("kind", { enum: GOAL_KINDS }).notNull().default("personal"),
    icon: text("icon", { enum: GOAL_ICONS }).notNull().default("target"),
    color: text("color", { enum: GOAL_COLORS }).notNull().default("teal"),
    /** Why the goal matters, in the person's own words. */
    purpose: text("purpose").notNull().default(""),
    /** How everyone will know the goal is done. */
    successCriteria: text("success_criteria").notNull().default(""),
    /** Shared goals: what members see of each other's tasks. */
    visibility: text("visibility", { enum: GOAL_VISIBILITIES }).notNull().default("everyone"),
    /** Optimistic lock for settings edits by several people. */
    version: integer("version").notNull().default(1),
    /** Goals made by the breakdown planner: their period key (e.g. "m2027-03"), "root" on the top goal. */
    planKey: text("plan_key"),
    /** On a planned top goal: the preferences it was built with, so it can be recalculated. */
    planSettings: jsonb("plan_settings").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("goals_user_idx").on(t.userId, t.level),
    index("goals_parent_idx").on(t.parentId),
  ],
);

export const goalMilestones = pgTable(
  "goal_milestones",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    dueDate: date("due_date"),
    weight: doublePrecision("weight").notNull().default(1),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    sortOrder: integer("sort_order").notNull().default(0),
    /** "objective" = a target for one month (period_start..period_end). */
    kind: text("kind", { enum: MILESTONE_KINDS }).notNull().default("milestone"),
    /** Shared goals: the person responsible. Null means everyone together. */
    assigneeId: uuid("assignee_id").references(() => users.id, { onDelete: "set null" }),
    periodStart: date("period_start"),
    periodEnd: date("period_end"),
    /** Optional amount to reach, in the goal's unit (for example 500 for "save $500 in March"). */
    targetValue: doublePrecision("target_value"),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "set null" }),
    /** Items ("item" kind, e.g. a book): author or other creator. */
    creator: text("creator").notNull().default(""),
    /** Items: total size (e.g. 320 pages), if known. */
    size: doublePrecision("size"),
    sizeUnit: text("size_unit").notNull().default(""),
    /** Items: planned start (the due date is the planned finish). */
    startDate: date("start_date"),
    /** Items: the person chose the dates, so recalculating the plan keeps them. */
    datesFixed: boolean("dates_fixed").notNull().default(false),
    /** Items: amount done as the person entered it (e.g. pages read). Null: counted from finished tasks. */
    progressValue: doublePrecision("progress_value"),
    priority: priority("priority").notNull().default("medium"),
    createdAt: createdAt(),
  },
  (t) => [index("milestones_goal_idx").on(t.goalId), index("milestones_user_idx").on(t.userId)],
);

export const progressSnapshots = pgTable(
  "progress_snapshots",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    value: doublePrecision("value"),
    progressPct: doublePrecision("progress_pct").notNull(),
    source: text("source", { enum: ["manual", "auto"] })
      .notNull()
      .default("manual"),
    note: text("note"),
  },
  (t) => [index("snapshots_goal_idx").on(t.goalId, t.capturedAt)],
);

// ---------------------------------------------------------------- shared goals

/** People taking part in a shared goal. Rows are kept after someone leaves so their work stays attributed. */
export const goalParticipants = pgTable(
  "goal_participants",
  {
    id: id(),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: PARTICIPANT_ROLES }).notNull().default("member"),
    status: text("status", { enum: PARTICIPANT_STATUSES }).notNull().default("active"),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    leftAt: timestamp("left_at", { withTimezone: true }),
    /** This person gets no notifications about this goal. */
    muted: boolean("muted").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("goal_participants_goal_user_idx").on(t.goalId, t.userId),
    index("goal_participants_user_idx").on(t.userId, t.status),
    uniqueIndex("goal_participants_one_owner_idx")
      .on(t.goalId)
      .where(sql`${t.role} = 'owner' and ${t.status} = 'active'`),
  ],
);

/**
 * Invitations to a shared goal. A direct invite names one person (an account or an email) and works
 * once; a link invite works for anyone signed in, up to `max_uses`. Only a SHA-256 hash of the token
 * is stored.
 */
export const goalInvitations = pgTable(
  "goal_invitations",
  {
    id: id(),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    invitedBy: uuid("invited_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: INVITE_KINDS }).notNull(),
    inviteeUserId: uuid("invitee_user_id").references(() => users.id, { onDelete: "cascade" }),
    /** Lower-cased email for direct invites. */
    inviteeEmail: text("invitee_email"),
    role: text("role", { enum: PARTICIPANT_ROLES }).notNull().default("member"),
    tokenHash: text("token_hash").notNull(),
    status: text("status", { enum: INVITE_STATUSES }).notNull().default("pending"),
    maxUses: integer("max_uses").notNull().default(1),
    uses: integer("uses").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("goal_invitations_token_idx").on(t.tokenHash),
    index("goal_invitations_goal_idx").on(t.goalId, t.status),
    index("goal_invitations_user_idx").on(t.inviteeUserId, t.status),
    index("goal_invitations_email_idx").on(t.inviteeEmail, t.status),
  ],
);

// ---------------------------------------------------------------- shared goal activity

/** What happened in a shared goal, written in the same transaction as the change itself. */
export const goalActivities = pgTable(
  "goal_activities",
  {
    id: id(),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    /** Null once the person deletes their account; the history stays. */
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    kind: text("kind", { enum: ACTIVITY_KINDS }).notNull(),
    /** The task or milestone it is about, when there is one (no foreign key: history outlives it). */
    subjectId: uuid("subject_id"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("goal_activities_goal_idx").on(t.goalId, t.createdAt), index("goal_activities_subject_idx").on(t.subjectId, t.actorId, t.kind)],
);

/** Comments on an activity, or (without one) posts and cheers on the goal's feed. */
export const goalComments = pgTable(
  "goal_comments",
  {
    id: id(),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    activityId: uuid("activity_id").references(() => goalActivities.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    /** A quick word of encouragement, shown with a little more celebration. */
    isCheer: boolean("is_cheer").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index("goal_comments_goal_idx").on(t.goalId, t.createdAt), index("goal_comments_activity_idx").on(t.activityId)],
);

export const goalReactions = pgTable(
  "goal_reactions",
  {
    activityId: uuid("activity_id")
      .notNull()
      .references(() => goalActivities.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji", { enum: REACTION_EMOJIS }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.activityId, t.userId, t.emoji] })],
);

// ---------------------------------------------------------------- tasks

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    goalId: uuid("goal_id").references(() => goals.id, {
      onDelete: "set null",
    }),
    milestoneId: uuid("milestone_id").references(() => goalMilestones.id, {
      onDelete: "set null",
    }),
    parentTaskId: uuid("parent_task_id").references(
      (): AnyPgColumn => tasks.id,
      { onDelete: "cascade" },
    ),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    notes: text("notes").notNull().default(""),
    status: taskStatus("status").notNull().default("todo"),
    priority: priority("priority").notNull().default("medium"),
    scheduledStart: timestamp("scheduled_start", { withTimezone: true }),
    scheduledEnd: timestamp("scheduled_end", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    estimatedMinutes: integer("estimated_minutes"),
    /** Optional manual override of remaining effort; otherwise estimated - actual. */
    remainingMinutes: integer("remaining_minutes"),
    /** Cached sum of focus work-session minutes (kept in sync by the timer service). */
    actualMinutes: integer("actual_minutes").notNull().default(0),
    allowOverlap: boolean("allow_overlap").notNull().default(false),
    recurringRuleId: uuid("recurring_rule_id").references(
      () => recurringRules.id,
      { onDelete: "set null" },
    ),
    /** For generated recurring instances, the template task. */
    recurrenceParentId: uuid("recurrence_parent_id").references(
      (): AnyPgColumn => tasks.id,
      {
        onDelete: "set null",
      },
    ),
    carryOverCount: integer("carry_over_count").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    /** Shared goals: who gave this task to its owner, when it was someone else. */
    assignedBy: uuid("assigned_by").references(() => users.id, { onDelete: "set null" }),
    /** Shared goals: tasks done together share a joint id (one row per person). */
    jointId: uuid("joint_id"),
    /** "all": done when everyone has done their part. "any": done when one person does it. */
    jointMode: text("joint_mode").$type<JointMode>(),
    /** Who finished it, when that was not the owner (a joint "any" task someone else did). */
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "set null" }),
    /** Made by the breakdown planner (recalculating may replace it while it's untouched). */
    planGenerated: boolean("plan_generated").notNull().default(false),
    /** Planned amount of work in the plan's size unit, e.g. 12 pages. */
    planAmount: doublePrecision("plan_amount"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tasks_user_status_idx").on(t.userId, t.status),
    index("tasks_goal_start_idx").on(t.goalId, t.scheduledStart),
    index("tasks_joint_idx").on(t.jointId).where(sql`${t.jointId} is not null`),
    index("tasks_user_start_idx").on(t.userId, t.scheduledStart),
    index("tasks_user_due_idx").on(t.userId, t.dueAt),
    index("tasks_goal_idx").on(t.goalId),
    index("tasks_parent_idx").on(t.parentTaskId),
    uniqueIndex("tasks_recurrence_instance_idx")
      .on(t.recurrenceParentId, t.scheduledStart)
      .where(sql`${t.recurrenceParentId} is not null`),
  ],
);

export const taskDependencies = pgTable(
  "task_dependencies",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    dependsOnTaskId: uuid("depends_on_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.dependsOnTaskId] })],
);

export const taskChecklistItems = pgTable(
  "task_checklist_items",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    done: boolean("done").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("checklist_task_idx").on(t.taskId)],
);

export const workSessions = pgTable(
  "work_sessions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    kind: text("kind", { enum: ["focus", "break"] })
      .notNull()
      .default("focus"),
    source: text("source", { enum: ["timer", "pomodoro", "manual"] })
      .notNull()
      .default("timer"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    /** When set, the session is currently paused since this instant. */
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    /** Total paused milliseconds accumulated before `pausedAt`. */
    pausedMs: bigint("paused_ms", { mode: "number" }).notNull().default(0),
    /** Planned length for pomodoro sessions. */
    plannedMinutes: integer("planned_minutes"),
    note: text("note").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("sessions_user_started_idx").on(t.userId, t.startedAt),
    index("work_sessions_task_idx").on(t.taskId),
    index("work_sessions_active_idx")
      .on(t.userId)
      .where(sql`${t.endedAt} is null`),
  ],
);

// ---------------------------------------------------------------- reminders

export const reminders = pgTable(
  "reminders",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: reminderKind("kind").notNull(),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "cascade" }),
    /** Set for a habit's own daily reminder (kind "habit"); the time lives on the habit. */
    habitId: uuid("habit_id").references(() => habits.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    url: text("url"),
    /** Minutes before the task start / deadline (task-relative reminders). */
    offsetMinutes: integer("offset_minutes"),
    recurringRuleId: uuid("recurring_rule_id").references(
      () => recurringRules.id,
      { onDelete: "set null" },
    ),
    /** Next instant this reminder is due (UTC). Null when finished. */
    nextFireAt: timestamp("next_fire_at", { withTimezone: true }),
    snoozedUntil: timestamp("snoozed_until", { withTimezone: true }),
    channels: channel("channels")
      .array()
      .notNull()
      .default(sql`'{in_app}'::notification_channel[]`),
    active: boolean("active").notNull().default(true),
    lastFiredAt: timestamp("last_fired_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("reminders_due_idx")
      .on(t.nextFireAt)
      .where(sql`${t.active} and ${t.nextFireAt} is not null`),
    index("reminders_user_idx").on(t.userId),
    uniqueIndex("reminders_system_kind_idx")
      .on(t.userId, t.kind)
      .where(
        sql`${t.taskId} is null and ${t.goalId} is null and ${t.habitId} is null and ${t.kind} <> 'custom'`,
      ),
    uniqueIndex("reminders_habit_idx").on(t.habitId).where(sql`${t.habitId} is not null`),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reminderId: uuid("reminder_id").references(() => reminders.id, {
      onDelete: "set null",
    }),
    /** Idempotency key: one notification per reminder occurrence, even if a job retries. */
    fireKey: text("fire_key").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    url: text("url"),
    deliveredChannels: channel("delivered_channels")
      .array()
      .notNull()
      .default(sql`'{}'::notification_channel[]`),
    deliveryErrors: jsonb("delivery_errors").$type<Record<string, string>>(),
    readAt: timestamp("read_at", { withTimezone: true }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    /** Set for shared-goal notifications, so preferences and the daily cap can find them. */
    eventKind: text("event_kind", { enum: COLLAB_EVENTS }),
    /** Push and email still to send, held until this time (the end of quiet hours). */
    pushAfter: timestamp("push_after", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("notifications_fire_key_idx").on(t.fireKey),
    index("notifications_user_idx").on(t.userId, t.createdAt),
    index("notifications_push_after_idx").on(t.pushAfter).where(sql`${t.pushAfter} is not null`),
  ],
);

/** How each person wants to hear about each kind of shared-goal event. No row = the default. */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    eventKind: text("event_kind", { enum: COLLAB_EVENTS }).notNull(),
    frequency: text("frequency", { enum: COLLAB_FREQUENCIES }).notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.eventKind] })],
);

/** Shared-goal events waiting for the person's daily summary. */
export const collabDigestItems = pgTable(
  "collab_digest_items",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "cascade" }),
    eventKind: text("event_kind", { enum: COLLAB_EVENTS }).notNull(),
    /** Same key the instant notification would have used, so a retried event is saved once. */
    fireKey: text("fire_key").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    url: text("url"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("collab_digest_fire_key_idx").on(t.fireKey),
    index("collab_digest_pending_idx").on(t.userId, t.createdAt).where(sql`${t.sentAt} is null`),
  ],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("push_endpoint_idx").on(t.endpoint)],
);

// ---------------------------------------------------------------- notes

export const reviewReports = pgTable(
  "review_reports",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    periodType: periodType("period_type").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    /** Snapshot of computed metrics at the time the review was saved. */
    metrics: jsonb("metrics")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    summary: text("summary").notNull().default(""),
    summarySource: text("summary_source", { enum: ["none", "rules", "ai"] })
      .notNull()
      .default("none"),
    wins: text("wins").notNull().default(""),
    obstacles: text("obstacles").notNull().default(""),
    lessons: text("lessons").notNull().default(""),
    decisions: text("decisions").notNull().default(""),
    nextPriorities: text("next_priorities").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("reviews_period_idx").on(t.userId, t.periodType, t.periodStart),
  ],
);

export const notes = pgTable(
  "notes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: noteKind("kind").notNull().default("quick"),
    title: text("title").notNull().default(""),
    body: text("body").notNull().default(""),
    goalId: uuid("goal_id").references(() => goals.id, {
      onDelete: "set null",
    }),
    taskId: uuid("task_id").references(() => tasks.id, {
      onDelete: "set null",
    }),
    workSessionId: uuid("work_session_id").references(() => workSessions.id, {
      onDelete: "set null",
    }),
    reviewReportId: uuid("review_report_id").references(
      () => reviewReports.id,
      { onDelete: "set null" },
    ),
    journalDate: date("journal_date"),
    /** Journal entries: how the day felt, 1 (awful) to 5 (great); null when not set. */
    mood: integer("mood"),
    favorite: boolean("favorite").notNull().default(false),
    search: tsvector("search").generatedAlwaysAs(
      sql`to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(body, ''))`,
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("notes_user_idx").on(t.userId, t.updatedAt),
    index("notes_search_idx").using("gin", t.search),
    uniqueIndex("notes_journal_day_idx")
      .on(t.userId, t.journalDate)
      .where(sql`${t.kind} = 'journal'`),
  ],
);

export const tags = pgTable(
  "tags",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
  },
  (t) => [uniqueIndex("tags_user_name_idx").on(t.userId, t.name)],
);

export const noteTags = pgTable(
  "note_tags",
  {
    noteId: uuid("note_id")
      .notNull()
      .references(() => notes.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.noteId, t.tagId] })],
);

/** Tags on tasks. Shares the per-user `tags` vocabulary with notes. */
export const taskTags = pgTable(
  "task_tags",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => tags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.tagId] }), index("task_tags_tag_idx").on(t.tagId)],
);

/** A reusable starting point for new tasks: the fields worth repeating, plus tags and a checklist. */
export const taskTemplates = pgTable(
  "task_templates",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    priority: priority("priority").notNull().default("medium"),
    estimatedMinutes: integer("estimated_minutes"),
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    checklist: text("checklist").array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("task_templates_user_name_idx").on(t.userId, t.name)],
);

// ---------------------------------------------------------------- habits

export const habits = pgTable(
  "habits",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    goalId: uuid("goal_id").references(() => goals.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    frequency: text("frequency", { enum: HABIT_FREQUENCIES })
      .notNull()
      .default("daily"),
    /** ISO weekdays (1 = Monday) the habit is due on; used when frequency is "specific_days". */
    daysOfWeek: integer("days_of_week")
      .array()
      .notNull()
      .default(sql`'{1,2,3,4,5,6,7}'::integer[]`),
    /** Check-ins needed per week; used when frequency is "weekly". */
    timesPerWeek: integer("times_per_week").notNull().default(3),
    /** "build" (do it) or "quit" (avoid it; a logged day is a slip). */
    kind: text("kind", { enum: HABIT_KINDS }).notNull().default("build"),
    /** Emoji shown beside the habit. */
    emoji: text("emoji", { enum: HABIT_EMOJIS }).notNull().default("✨"),
    /** Bright colour for the habit's tile and check circle (a `pop-*` name). */
    color: text("color", { enum: HABIT_COLORS }).notNull().default("orange"),
    /** Morning, afternoon or evening routine, or any time of day. */
    routine: text("routine", { enum: HABIT_ROUTINES }).notNull().default("anytime"),
    /** "check" (done or not), "amount" (in `unit`) or "duration" (minutes). */
    measure: text("measure", { enum: HABIT_MEASURES }).notNull().default("check"),
    /**
     * Daily target for amount/duration habits you build (reach at least this), or the daily limit
     * for ones you quit (stay at or under it). Null for "check" habits. Minutes for durations.
     */
    target: doublePrecision("target"),
    /** Unit label for amount habits, e.g. "glasses". */
    unit: text("unit").notNull().default(""),
    /** Local "HH:MM" for a daily reminder on the habit's scheduled days; null for none. */
    reminderTime: text("reminder_time"),
    /** First local date the habit counts from (streaks and consistency never look earlier). */
    startDate: date("start_date").notNull(),
    /** A household chore this habit tracks: completing the chore checks the habit in. */
    choreId: uuid("chore_id").references((): AnyPgColumn => chores.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("habits_user_idx").on(t.userId, t.archivedAt)],
);

/**
 * A person's theme for one calendar year: a word of the year, an intention in their own words, and
 * a vision board of short emoji tiles (what the year should feel like or bring).
 */
export const yearVisions = pgTable(
  "year_visions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    year: integer("year").notNull(),
    word: text("word").notNull().default(""),
    intention: text("intention").notNull().default(""),
    color: text("color", { enum: HABIT_COLORS }).notNull().default("violet"),
    items: jsonb("items").$type<{ emoji: string; text: string }[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("year_visions_user_year_idx").on(t.userId, t.year)],
);
export type YearVision = typeof yearVisions.$inferSelect;

/**
 * One row per habit per local date that has a log: done (check habits you build), a slip (check
 * habits you quit), or the day's total in `value` (amount and duration habits).
 */
export const habitCheckins = pgTable(
  "habit_checkins",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    habitId: uuid("habit_id")
      .notNull()
      .references(() => habits.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    /** The day's total for amount/duration habits (minutes for durations); null for check habits. */
    value: doublePrecision("value"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("habit_checkins_day_idx").on(t.habitId, t.date),
    index("habit_checkins_user_idx").on(t.userId, t.date),
  ],
);

// ---------------------------------------------------------------- password reset

/** Single-use password reset links. Only a SHA-256 hash of the emailed token is stored. */
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("password_reset_token_hash_idx").on(t.tokenHash),
    index("password_reset_user_idx").on(t.userId),
  ],
);

// ---------------------------------------------------------------- AI suggestions

/**
 * Proposals made by the planner or the AI. They never change real data by themselves:
 * accepting one runs the normal service operation and records what it created.
 */
export const aiSuggestions = pgTable(
  "ai_suggestions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: SUGGESTION_KINDS }).notNull(),
    title: text("title").notNull(),
    /** Kind-specific proposal, validated again on accept. */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** "rules" (built-in planner) or "ai". */
    source: text("source", { enum: ["rules", "ai"] })
      .notNull()
      .default("rules"),
    status: text("status", { enum: SUGGESTION_STATUSES })
      .notNull()
      .default("pending"),
    /** What accepting created, e.g. { rootId, goals, tasks }. */
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("ai_suggestions_user_status_idx").on(t.userId, t.status, t.createdAt),
  ],
);

// ---------------------------------------------------------------- AI chat and MCP access

/** Short-lived bearer tokens for /api/mcp. Only a SHA-256 hash is stored. */
export const mcpTokens = pgTable(
  "mcp_tokens",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    /** Who the token was issued to, e.g. "goalflow-chat". */
    client: text("client").notNull(),
    scopes: text("scopes").array().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    /** Set for tokens issued to an outside app through OAuth; revoking the grant revokes them. */
    grantId: uuid("grant_id").references((): AnyPgColumn => oauthGrants.id, {
      onDelete: "cascade",
    }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("mcp_tokens_hash_idx").on(t.tokenHash),
    index("mcp_tokens_user_idx").on(t.userId, t.expiresAt),
    index("mcp_tokens_grant_idx").on(t.grantId),
  ],
);

/**
 * Outside apps that can ask a person to connect (OAuth 2.1 public clients). The id is either the
 * URL of the app's Client ID Metadata Document, fetched and cached, or an id issued by dynamic
 * registration. Not user-owned: a row only describes the app.
 */
export const oauthClients = pgTable("oauth_clients", {
  clientId: text("client_id").primaryKey(),
  kind: text("kind").notNull(),
  clientName: text("client_name").notNull(),
  clientUri: text("client_uri"),
  redirectUris: text("redirect_uris").array().notNull(),
  /** For metadata documents: when the cached copy must be fetched again. */
  refreshAfter: timestamp("refresh_after", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** One person's permission for one app. Revoking it signs the app out everywhere. */
export const oauthGrants = pgTable(
  "oauth_grants",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.clientId, { onDelete: "cascade" }),
    scopes: text("scopes").array().notNull(),
    createdAt: createdAt(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (t) => [
    index("oauth_grants_user_idx").on(t.userId, t.revokedAt),
    index("oauth_grants_client_idx").on(t.clientId),
  ],
);

/** Single-use authorization codes (stored hashed, valid for two minutes, PKCE S256 only). */
export const oauthCodes = pgTable(
  "oauth_codes",
  {
    id: id(),
    codeHash: text("code_hash").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => oauthGrants.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    redirectUri: text("redirect_uri").notNull(),
    codeChallenge: text("code_challenge").notNull(),
    scopes: text("scopes").array().notNull(),
    resource: text("resource").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("oauth_codes_hash_idx").on(t.codeHash)],
);

/** Refresh tokens (stored hashed). Each one works once; using it again revokes the whole grant. */
export const oauthRefreshTokens = pgTable(
  "oauth_refresh_tokens",
  {
    id: id(),
    tokenHash: text("token_hash").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    grantId: uuid("grant_id")
      .notNull()
      .references(() => oauthGrants.id, { onDelete: "cascade" }),
    scopes: text("scopes").array().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("oauth_refresh_tokens_hash_idx").on(t.tokenHash),
    index("oauth_refresh_tokens_grant_idx").on(t.grantId),
  ],
);

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("ai_conversations_user_idx").on(t.userId, t.updatedAt)],
);

export const aiMessages = pgTable(
  "ai_messages",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    /** Names of the MCP tools the assistant called for this reply. */
    toolCalls: text("tool_calls")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Suggestions the assistant proposed in this reply, shown as Accept / Dismiss cards. */
    suggestionIds: uuid("suggestion_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** "ai" or "rules" (built-in fallback when no AI key is configured). */
    source: text("source", { enum: ["rules", "ai"] }),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    createdAt: createdAt(),
  },
  (t) => [
    index("ai_messages_conversation_idx").on(t.conversationId, t.createdAt),
  ],
);

export const AI_ROUTINES = ["morning_plan", "weekly_checkin"] as const;
export type AiRoutine = (typeof AI_ROUTINES)[number];

/**
 * One run of an AI routine (the morning plan or the weekly check-in). A scheduled run is claimed
 * with a unique key per person, routine and local date, so several schedulers never run it twice.
 */
export const aiRoutineRuns = pgTable(
  "ai_routine_runs",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    routine: text("routine", { enum: AI_ROUTINES }).notNull(),
    /** The person's local date the run is for. */
    localDate: date("local_date").notNull(),
    trigger: text("trigger", { enum: ["schedule", "manual"] }).notNull().default("schedule"),
    status: text("status", { enum: ["running", "done", "failed", "skipped"] }).notNull().default("running"),
    /** "ai" (Claude) or "rules" (the built-in assistant, without an AI key or over the daily limit). */
    source: text("source", { enum: ["rules", "ai"] }),
    conversationId: uuid("conversation_id").references(() => aiConversations.id, { onDelete: "set null" }),
    suggestionIds: uuid("suggestion_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    error: text("error"),
    startedAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("ai_routine_runs_scheduled_idx").on(t.userId, t.routine, t.localDate).where(sql`${t.trigger} = 'schedule'`),
    index("ai_routine_runs_user_idx").on(t.userId, t.startedAt),
  ],
);

// ---------------------------------------------------------------- audit

export const auditEvents = pgTable(
  "audit_events",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    action: text("action").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_entity_idx").on(t.entityType, t.entityId),
    index("audit_user_idx").on(t.userId, t.createdAt),
  ],
);

// ---------------------------------------------------------------- lifestyle: money

const money = (name: string) => numeric(name, { precision: 14, scale: 2, mode: "number" });

/** A person's money settings: main currency, exchange rates, monthly income and budget method. */
export const moneySettings = pgTable("money_settings", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** Main currency: totals, budgets and charts are shown in it. */
  currency: text("currency").notNull().default("ETB"),
  /** Value of one unit of each other currency in the main currency, e.g. { "USD": 155 }. */
  rates: jsonb("rates").$type<Record<string, number>>().notNull().default({}),
  /** Expected monthly income in the main currency (the base for percentage budgets). */
  monthlyIncome: money("monthly_income"),
  method: text("method", { enum: BUDGET_METHODS }).notNull().default("50_30_20"),
  /** Percentages for the "custom" method. */
  customSplit: jsonb("custom_split").$type<Partial<Record<BudgetBucket, number>>>(),
  /** Unused category budget is added to next month's. */
  carryOver: boolean("carry_over").notNull().default(false),
  updatedAt: updatedAt(),
});

export const moneyCategories = pgTable(
  "money_categories",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: TXN_KINDS }).notNull(),
    emoji: text("emoji").notNull().default("✨"),
    color: text("color", { enum: LIFESTYLE_COLORS }).notNull().default("violet"),
    /** Needs, wants or savings, for 50/30/20-style plans. Null for income. */
    bucket: text("bucket", { enum: BUDGET_BUCKETS }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    index("money_categories_user_idx").on(t.userId),
    uniqueIndex("money_categories_name_idx").on(t.userId, t.kind, sql`lower(${t.name})`),
  ],
);

export const savingsGoals = pgTable(
  "savings_goals",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The matching goal in the goal hierarchy, kept in step with the saved amount. */
    goalId: uuid("goal_id").references(() => goals.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    emoji: text("emoji").notNull().default("🐷"),
    color: text("color", { enum: LIFESTYLE_COLORS }).notNull().default("green"),
    currency: text("currency").notNull(),
    targetAmount: money("target_amount").notNull(),
    savedAmount: money("saved_amount").notNull().default(0),
    targetDate: date("target_date"),
    monthlyContribution: money("monthly_contribution"),
    priority: text("priority", { enum: SAVINGS_PRIORITIES }).notNull().default("medium"),
    notes: text("notes").notNull().default(""),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("savings_goals_user_idx").on(t.userId)],
);

/** Recurring expenses (rent, internet, subscriptions). `next_due` moves on each time one is paid. */
export const bills = pgTable(
  "bills",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    emoji: text("emoji").notNull().default("🧾"),
    amount: money("amount").notNull(),
    currency: text("currency").notNull(),
    categoryId: uuid("category_id").references(() => moneyCategories.id, { onDelete: "set null" }),
    repeatUnit: text("repeat_unit", { enum: REPEAT_UNITS }).notNull().default("month"),
    repeatEvery: integer("repeat_every").notNull().default(1),
    weekdays: integer("weekdays").array(),
    monthDay: integer("month_day"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    /** The next unpaid due date; null once the bill has ended. */
    nextDue: date("next_due"),
    /** Days before the due date to remind; null for no reminder. */
    remindDaysBefore: integer("remind_days_before"),
    paymentMethod: text("payment_method", { enum: PAYMENT_METHODS }),
    notes: text("notes").notNull().default(""),
    lastPaidOn: date("last_paid_on"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("bills_user_due_idx").on(t.userId, t.nextDue)],
);

export const moneyTransactions = pgTable(
  "money_transactions",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: TXN_KINDS }).notNull(),
    amount: money("amount").notNull(),
    currency: text("currency").notNull(),
    categoryId: uuid("category_id").references(() => moneyCategories.id, { onDelete: "set null" }),
    /** Local calendar date of the payment. */
    date: date("date").notNull(),
    title: text("title").notNull().default(""),
    note: text("note").notNull().default(""),
    paymentMethod: text("payment_method", { enum: PAYMENT_METHODS }),
    /** Set when the transaction paid a bill (marking a bill paid records it). */
    billId: uuid("bill_id").references(() => bills.id, { onDelete: "set null" }),
    /** Set when the money went into a savings goal. */
    savingsGoalId: uuid("savings_goal_id").references(() => savingsGoals.id, { onDelete: "set null" }),
    /** Set when the money was spent on a trip (Travel). */
    tripId: uuid("trip_id").references((): AnyPgColumn => trips.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("money_transactions_trip_idx").on(t.tripId),
    index("money_transactions_user_date_idx").on(t.userId, t.date),
    index("money_transactions_category_idx").on(t.categoryId),
  ],
);

/**
 * A category's spending limit from `month` on. A month without its own row uses the latest
 * earlier one, so a limit stays until it is changed.
 */
export const moneyBudgets = pgTable(
  "money_budgets",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => moneyCategories.id, { onDelete: "cascade" }),
    /** First day of the month the limit starts in. */
    month: date("month").notNull(),
    amount: money("amount").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("money_budgets_month_idx").on(t.userId, t.categoryId, t.month)],
);

export type MoneySettings = typeof moneySettings.$inferSelect;
export type MoneyCategory = typeof moneyCategories.$inferSelect;
export type MoneyTransaction = typeof moneyTransactions.$inferSelect;
export type SavingsGoal = typeof savingsGoals.$inferSelect;
export type Bill = typeof bills.$inferSelect;

// ---------------------------------------------------------------- lifestyle: household

/**
 * A home shared by the people in it. Everything in Household belongs to a household, not a person,
 * so everyone in it sees and changes the same chores, lists and inventory.
 */
export const households = pgTable("households", {
  id: id(),
  ownerId: uuid("owner_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull().default("Our home"),
  /** How many people live there, for planning amounts and splitting chores. */
  size: integer("size").notNull().default(1),
  currency: text("currency").notNull().default("ETB"),
  budgetTotal: money("budget_total"),
  budgetGroceries: money("budget_groceries"),
  budgetCleaning: money("budget_cleaning"),
  budgetMaintenance: money("budget_maintenance"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * People in a household. A row with a `user_id` is someone with an account (they can sign in and see
 * the household); a row without one is someone chores can be given to, like a child.
 * A person with an account is in at most one household at a time.
 */
export const householdMembers = pgTable(
  "household_members",
  {
    id: id(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    color: text("color", { enum: LIFESTYLE_COLORS }).notNull().default("sky"),
    role: text("role", { enum: HOUSEHOLD_ROLES }).notNull().default("member"),
    active: boolean("active").notNull().default(true),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("household_members_household_idx").on(t.householdId),
    uniqueIndex("household_members_one_home_idx").on(t.userId).where(sql`${t.userId} is not null and ${t.active}`),
  ],
);

/** Invite links to a household. Only a SHA-256 hash of the token is stored. */
export const householdInvites = pgTable(
  "household_invites",
  {
    id: id(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    maxUses: integer("max_uses").notNull().default(5),
    uses: integer("uses").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("household_invites_token_idx").on(t.tokenHash)],
);

/** A household chore, one-off (no repeat) or repeating. `next_due` moves on each time it is done. */
export const chores = pgTable(
  "chores",
  {
    id: id(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    category: text("category", { enum: CHORE_CATEGORIES }).notNull().default("cleaning"),
    priority: text("priority", { enum: PRIORITY3 }).notNull().default("medium"),
    estimatedMinutes: integer("estimated_minutes"),
    startDate: date("start_date").notNull(),
    /** Local "HH:MM" it should be done by; null for any time of day. */
    dueTime: text("due_time"),
    /** Null for a one-off chore. */
    repeatUnit: text("repeat_unit", { enum: REPEAT_UNITS }),
    repeatEvery: integer("repeat_every").notNull().default(1),
    weekdays: integer("weekdays").array(),
    monthDay: integer("month_day"),
    endDate: date("end_date"),
    /** The next date it's due; null once a one-off chore is done or a repeat has ended. */
    nextDue: date("next_due"),
    assigneeId: uuid("assignee_id").references(() => householdMembers.id, { onDelete: "set null" }),
    /** Remind the person it's given to (or everyone) on the day. */
    remind: boolean("remind").notNull().default(false),
    notes: text("notes").notNull().default(""),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("chores_household_due_idx").on(t.householdId, t.nextDue)],
);

/** One row each time a chore is done (or skipped) for a due date. */
export const choreLogs = pgTable(
  "chore_logs",
  {
    id: id(),
    choreId: uuid("chore_id")
      .notNull()
      .references(() => chores.id, { onDelete: "cascade" }),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    dueDate: date("due_date").notNull(),
    doneOn: date("done_on").notNull(),
    doneBy: uuid("done_by").references(() => householdMembers.id, { onDelete: "set null" }),
    skipped: boolean("skipped").notNull().default(false),
    minutes: integer("minutes"),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("chore_logs_once_idx").on(t.choreId, t.dueDate),
    index("chore_logs_household_idx").on(t.householdId, t.doneOn),
  ],
);

/**
 * A shopping list, or a template (`is_template`) that makes a new list on its own repeat, e.g.
 * "Monthly staples" every month. Completing a list can record its total in Money & Budgeting.
 */
export const shoppingLists = pgTable(
  "shopping_lists",
  {
    id: id(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    emoji: text("emoji").notNull().default("🛒"),
    /** The day the shopping is planned for. */
    shopOn: date("shop_on"),
    isTemplate: boolean("is_template").notNull().default(false),
    repeatUnit: text("repeat_unit", { enum: REPEAT_UNITS }),
    repeatEvery: integer("repeat_every").notNull().default(1),
    weekdays: integer("weekdays").array(),
    monthDay: integer("month_day"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    /** Templates: the next date a list is made for. */
    nextRun: date("next_run"),
    /** Lists made from a template. */
    templateId: uuid("template_id").references((): AnyPgColumn => shoppingLists.id, { onDelete: "set null" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedOn: date("completed_on"),
    completedBy: uuid("completed_by").references(() => users.id, { onDelete: "set null" }),
    /** The expense recorded in the completer's Money & Budgeting. */
    transactionId: uuid("transaction_id").references(() => moneyTransactions.id, { onDelete: "set null" }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("shopping_lists_household_idx").on(t.householdId, t.completedAt),
    uniqueIndex("shopping_lists_template_run_idx").on(t.templateId, t.shopOn).where(sql`${t.templateId} is not null`),
  ],
);

export const shoppingItems = pgTable(
  "shopping_items",
  {
    id: id(),
    listId: uuid("list_id")
      .notNull()
      .references(() => shoppingLists.id, { onDelete: "cascade" }),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category", { enum: SHOP_CATEGORIES }).notNull().default("groceries"),
    quantity: doublePrecision("quantity").notNull().default(1),
    unit: text("unit").notNull().default(""),
    estimatedPrice: money("estimated_price"),
    actualPrice: money("actual_price"),
    purchasedOn: date("purchased_on"),
    priority: text("priority", { enum: PRIORITY3 }).notNull().default("medium"),
    purchased: boolean("purchased").notNull().default(false),
    purchasedBy: uuid("purchased_by").references(() => householdMembers.id, { onDelete: "set null" }),
    notes: text("notes").notNull().default(""),
    /** Buying it tops up this inventory item. */
    inventoryId: uuid("inventory_id").references((): AnyPgColumn => inventoryItems.id, { onDelete: "set null" }),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("shopping_items_list_idx").on(t.listId)],
);

export const inventoryItems = pgTable(
  "inventory_items",
  {
    id: id(),
    householdId: uuid("household_id")
      .notNull()
      .references(() => households.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category", { enum: SHOP_CATEGORIES }).notNull().default("groceries"),
    quantity: doublePrecision("quantity").notNull().default(0),
    unit: text("unit").notNull().default(""),
    minQuantity: doublePrecision("min_quantity").notNull().default(1),
    /** How often it is usually bought, e.g. every 1 month. Null when it isn't regular. */
    repeatUnit: text("repeat_unit", { enum: REPEAT_UNITS }),
    repeatEvery: integer("repeat_every").notNull().default(1),
    lastPurchased: date("last_purchased"),
    estimatedCost: money("estimated_cost"),
    notes: text("notes").notNull().default(""),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("inventory_items_household_idx").on(t.householdId)],
);

export type Household = typeof households.$inferSelect;
export type HouseholdMember = typeof householdMembers.$inferSelect;
export type Chore = typeof chores.$inferSelect;
export type ChoreLog = typeof choreLogs.$inferSelect;
export type ShoppingList = typeof shoppingLists.$inferSelect;
export type ShoppingItem = typeof shoppingItems.$inferSelect;
export type InventoryItem = typeof inventoryItems.$inferSelect;

// ---------------------------------------------------------------- lifestyle: travel

/**
 * A place someone wants to go, or has been. Owned by one person; when `householdId` is set, everyone
 * in that household sees and edits it too.
 */
export const travelDestinations = pgTable(
  "travel_destinations",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    householdId: uuid("household_id").references(() => households.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    country: text("country").notNull().default(""),
    emoji: text("emoji").notNull().default("✈️"),
    imageUrl: text("image_url"),
    status: text("status", { enum: DESTINATION_STATUSES }).notNull().default("dream"),
    bestTime: text("best_time").notNull().default(""),
    estimatedCost: money("estimated_cost"),
    currency: text("currency").notNull().default("ETB"),
    notes: text("notes").notNull().default(""),
    visitedOn: date("visited_on"),
    savingsGoalId: uuid("savings_goal_id").references(() => savingsGoals.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("travel_destinations_user_idx").on(t.userId), index("travel_destinations_household_idx").on(t.householdId)],
);

/** A trip with dates and a budget, shared like a destination. */
export const trips = pgTable(
  "trips",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    householdId: uuid("household_id").references(() => households.id, { onDelete: "set null" }),
    destinationId: uuid("destination_id").references(() => travelDestinations.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    emoji: text("emoji").notNull().default("✈️"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    travelers: integer("travelers").notNull().default(1),
    currency: text("currency").notNull().default("ETB"),
    budget: money("budget"),
    notes: text("notes").notNull().default(""),
    savingsGoalId: uuid("savings_goal_id").references(() => savingsGoals.id, { onDelete: "set null" }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("trips_user_idx").on(t.userId, t.startDate), index("trips_household_idx").on(t.householdId)],
);

/** One line of a trip: a plan on a day, something to pack, a document, or a booking with its cost. */
export const tripItems = pgTable(
  "trip_items",
  {
    id: id(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: TRIP_ITEM_KINDS }).notNull(),
    title: text("title").notNull(),
    /** Packing category, document kind or booking kind. */
    category: text("category").notNull().default("other"),
    date: date("date"),
    time: text("time"),
    location: text("location").notNull().default(""),
    cost: money("cost"),
    /** Document expiry or reference number go in notes/expiresOn. */
    expiresOn: date("expires_on"),
    done: boolean("done").notNull().default(false),
    notes: text("notes").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("trip_items_trip_idx").on(t.tripId, t.kind)],
);

export type TravelDestination = typeof travelDestinations.$inferSelect;
/** Friends invited to one trip, without joining the trip owner's household. */
export const tripMembers = pgTable(
  "trip_members",
  {
    id: id(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("trip_members_trip_user_idx").on(t.tripId, t.userId), index("trip_members_user_idx").on(t.userId)],
);

/** Invite links to one trip. Only a SHA-256 hash of the token is stored. */
export const tripInvites = pgTable(
  "trip_invites",
  {
    id: id(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    maxUses: integer("max_uses").notNull().default(10),
    uses: integer("uses").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("trip_invites_token_idx").on(t.tokenHash)],
);

export type Trip = typeof trips.$inferSelect;
export type TripItem = typeof tripItems.$inferSelect;
export type TripMember = typeof tripMembers.$inferSelect;

export type User = typeof users.$inferSelect;
export type Preferences = typeof userPreferences.$inferSelect;
export type AiRoutineRun = typeof aiRoutineRuns.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type GoalParticipant = typeof goalParticipants.$inferSelect;
export type GoalInvitation = typeof goalInvitations.$inferSelect;
export type Milestone = typeof goalMilestones.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type TaskTemplate = typeof taskTemplates.$inferSelect;
export type WorkSession = typeof workSessions.$inferSelect;
export type Reminder = typeof reminders.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type Note = typeof notes.$inferSelect;
export type ReviewReport = typeof reviewReports.$inferSelect;
export type Schedule = typeof schedules.$inferSelect;
export type RecurringRule = typeof recurringRules.$inferSelect;
export type Snapshot = typeof progressSnapshots.$inferSelect;
export type Habit = typeof habits.$inferSelect;
export type HabitCheckin = typeof habitCheckins.$inferSelect;
export type AiSuggestion = typeof aiSuggestions.$inferSelect;
export type AiConversation = typeof aiConversations.$inferSelect;
export type AiMessage = typeof aiMessages.$inferSelect;
export type OauthClient = typeof oauthClients.$inferSelect;
export type OauthGrant = typeof oauthGrants.$inferSelect;
export type GoalActivity = typeof goalActivities.$inferSelect;
export type GoalComment = typeof goalComments.$inferSelect;
export type CollabDigestItem = typeof collabDigestItems.$inferSelect;
