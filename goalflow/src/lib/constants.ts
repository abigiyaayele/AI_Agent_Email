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
export const SUGGESTION_KINDS = ["goal_plan", "tasks", "day_plan", "reschedule", "habit_checkin", "lifestyle"] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];
export const SUGGESTION_KIND_LABEL: Record<SuggestionKind, string> = {
  goal_plan: "Goal plan",
  tasks: "New tasks",
  day_plan: "Day plan",
  reschedule: "Reschedule",
  habit_checkin: "Habit check-in",
  lifestyle: "Money, household or travel",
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

// ---------------------------------------------------------------- lifestyle: money

/** Currencies people can record money in. The first is the default for new accounts. */
export const CURRENCIES = ["ETB", "USD", "EUR", "GBP", "KES", "AED", "SAR", "CAD"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const CURRENCY_LABEL: Record<Currency, string> = {
  ETB: "Ethiopian Birr (ETB)",
  USD: "US Dollar (USD)",
  EUR: "Euro (EUR)",
  GBP: "British Pound (GBP)",
  KES: "Kenyan Shilling (KES)",
  AED: "UAE Dirham (AED)",
  SAR: "Saudi Riyal (SAR)",
  CAD: "Canadian Dollar (CAD)",
};

export const TXN_KINDS = ["income", "expense"] as const;
export type TxnKind = (typeof TXN_KINDS)[number];

export const PAYMENT_METHODS = ["cash", "card", "bank_transfer", "mobile_money", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  cash: "Cash",
  card: "Card",
  bank_transfer: "Bank transfer",
  mobile_money: "Mobile money",
  other: "Other",
};

/** The three parts of a 50/30/20-style plan. Every expense category belongs to one of them. */
export const BUDGET_BUCKETS = ["needs", "wants", "savings"] as const;
export type BudgetBucket = (typeof BUDGET_BUCKETS)[number];
export const BUDGET_BUCKET_LABEL: Record<BudgetBucket, string> = { needs: "Needs", wants: "Wants", savings: "Savings & debt" };

/** Ready-made splits of monthly income between needs, wants and savings (percentages). */
export const BUDGET_METHODS = ["50_30_20", "70_20_10", "60_20_20", "custom", "none"] as const;
export type BudgetMethod = (typeof BUDGET_METHODS)[number];
export const BUDGET_METHOD_LABEL: Record<BudgetMethod, string> = {
  "50_30_20": "50 / 30 / 20",
  "70_20_10": "70 / 20 / 10",
  "60_20_20": "60 / 20 / 20",
  custom: "My own split",
  none: "No split, category limits only",
};
export const BUDGET_METHOD_SPLIT: Record<Exclude<BudgetMethod, "custom" | "none">, Record<BudgetBucket, number>> = {
  "50_30_20": { needs: 50, wants: 30, savings: 20 },
  "70_20_10": { needs: 70, wants: 20, savings: 10 },
  "60_20_20": { needs: 60, wants: 20, savings: 20 },
};

/** Categories every account starts with. People can rename, recolour, hide or add their own. */
export const DEFAULT_MONEY_CATEGORIES: { name: string; kind: TxnKind; emoji: string; color: HabitColor; bucket: BudgetBucket | null }[] = [
  { name: "Salary", kind: "income", emoji: "💼", color: "green", bucket: null },
  { name: "Freelance income", kind: "income", emoji: "💻", color: "teal", bucket: null },
  { name: "Other income", kind: "income", emoji: "🎁", color: "sky", bucket: null },
  { name: "Food and groceries", kind: "expense", emoji: "🛒", color: "orange", bucket: "needs" },
  { name: "Transportation", kind: "expense", emoji: "🚌", color: "sky", bucket: "needs" },
  { name: "Rent", kind: "expense", emoji: "🏠", color: "indigo", bucket: "needs" },
  { name: "Utilities", kind: "expense", emoji: "💡", color: "sun", bucket: "needs" },
  { name: "Health and fitness", kind: "expense", emoji: "💪", color: "green", bucket: "needs" },
  { name: "Shopping", kind: "expense", emoji: "🛍️", color: "pink", bucket: "wants" },
  { name: "Entertainment", kind: "expense", emoji: "🎬", color: "violet", bucket: "wants" },
  { name: "Family support", kind: "expense", emoji: "❤️", color: "coral", bucket: "needs" },
  { name: "Education", kind: "expense", emoji: "📚", color: "teal", bucket: "needs" },
  { name: "Savings", kind: "expense", emoji: "🐷", color: "green", bucket: "savings" },
  { name: "Other", kind: "expense", emoji: "✨", color: "violet", bucket: "wants" },
];

export const MONEY_EMOJIS = [
  "💼", "💻", "🎁", "🛒", "🚌", "🏠", "💡", "💪", "🛍️", "🎬", "❤️", "📚",
  "🐷", "✨", "☕", "🍽️", "⛽", "📱", "🌐", "💧", "🩺", "✈️", "🎓", "🧾",
] as const;

/** How a repeating item (a bill, a chore, a shopping run) repeats: every N days, weeks, months or years. */
export const REPEAT_UNITS = ["day", "week", "month", "year"] as const;
export type RepeatUnit = (typeof REPEAT_UNITS)[number];

export const SAVINGS_PRIORITIES = ["high", "medium", "low"] as const;
export type SavingsPriority = (typeof SAVINGS_PRIORITIES)[number];

/** Spending at or above this share of a budget raises a "close to the limit" alert. */
export const BUDGET_WARN_AT = 0.8;

// ---------------------------------------------------------------- lifestyle: household

export const CHORE_CATEGORIES = ["kitchen", "cleaning", "laundry", "bathroom", "bedroom", "outdoor", "shopping", "maintenance", "plants", "other"] as const;
export type ChoreCategory = (typeof CHORE_CATEGORIES)[number];
export const CHORE_CATEGORY_LABEL: Record<ChoreCategory, { label: string; emoji: string; tone: HabitColor }> = {
  kitchen: { label: "Kitchen", emoji: "🍽️", tone: "orange" },
  cleaning: { label: "Cleaning", emoji: "🧹", tone: "sky" },
  laundry: { label: "Laundry", emoji: "🧺", tone: "violet" },
  bathroom: { label: "Bathroom", emoji: "🛁", tone: "teal" },
  bedroom: { label: "Bedroom", emoji: "🛏️", tone: "indigo" },
  outdoor: { label: "Outdoor", emoji: "🌤️", tone: "sun" },
  shopping: { label: "Shopping", emoji: "🛒", tone: "green" },
  maintenance: { label: "Maintenance", emoji: "🔧", tone: "coral" },
  plants: { label: "Plants", emoji: "🪴", tone: "green" },
  other: { label: "Other", emoji: "✨", tone: "pink" },
};

/** Ready-made chores people can add with one tap; every field can be changed afterwards. */
export const CHORE_PRESETS: { title: string; category: ChoreCategory; minutes: number; unit: RepeatUnit; every: number; weekdays?: number[] }[] = [
  { title: "Wash the dishes", category: "kitchen", minutes: 20, unit: "day", every: 1 },
  { title: "Clean the kitchen", category: "kitchen", minutes: 30, unit: "week", every: 1 },
  { title: "Sweep and mop", category: "cleaning", minutes: 30, unit: "week", every: 1 },
  { title: "Vacuum", category: "cleaning", minutes: 25, unit: "week", every: 1 },
  { title: "Clean the bathroom", category: "bathroom", minutes: 40, unit: "week", every: 2 },
  { title: "Do the laundry", category: "laundry", minutes: 60, unit: "week", every: 1, weekdays: [6] },
  { title: "Iron clothes", category: "laundry", minutes: 40, unit: "week", every: 1 },
  { title: "Organise the bedroom", category: "bedroom", minutes: 20, unit: "week", every: 1 },
  { title: "Change bed sheets", category: "bedroom", minutes: 15, unit: "week", every: 2 },
  { title: "Take out the trash", category: "kitchen", minutes: 5, unit: "day", every: 2 },
  { title: "Grocery shopping", category: "shopping", minutes: 60, unit: "week", every: 1 },
  { title: "Clean the windows", category: "cleaning", minutes: 45, unit: "month", every: 1 },
  { title: "Water the plants", category: "plants", minutes: 10, unit: "day", every: 3 },
  { title: "Clean the refrigerator", category: "kitchen", minutes: 30, unit: "month", every: 1 },
  { title: "Organise wardrobes", category: "bedroom", minutes: 45, unit: "month", every: 3 },
  { title: "Deep clean the house", category: "cleaning", minutes: 180, unit: "month", every: 1 },
  { title: "Wash blankets and curtains", category: "laundry", minutes: 90, unit: "month", every: 3 },
  { title: "Maintain household appliances", category: "maintenance", minutes: 60, unit: "month", every: 6 },
];

export const SHOP_CATEGORIES = ["groceries", "produce", "meat_dairy", "cleaning", "toiletries", "kitchen", "laundry", "personal_care", "appliances", "furniture", "other"] as const;
export type ShopCategory = (typeof SHOP_CATEGORIES)[number];
export const SHOP_CATEGORY_LABEL: Record<ShopCategory, { label: string; emoji: string }> = {
  groceries: { label: "Groceries", emoji: "🛒" },
  produce: { label: "Vegetables and fruits", emoji: "🥬" },
  meat_dairy: { label: "Meat and dairy", emoji: "🥩" },
  cleaning: { label: "Cleaning supplies", emoji: "🧽" },
  toiletries: { label: "Toiletries", emoji: "🧻" },
  kitchen: { label: "Kitchen supplies", emoji: "🍳" },
  laundry: { label: "Laundry supplies", emoji: "🧴" },
  personal_care: { label: "Personal care", emoji: "🪥" },
  appliances: { label: "Household appliances", emoji: "🔌" },
  furniture: { label: "Furniture", emoji: "🛋️" },
  other: { label: "Other essentials", emoji: "📦" },
};

/** Household budget areas; each shopping category counts toward one of them. */
export const HOUSEHOLD_AREAS = ["groceries", "cleaning", "maintenance"] as const;
export type HouseholdArea = (typeof HOUSEHOLD_AREAS)[number];
export const HOUSEHOLD_AREA_LABEL: Record<HouseholdArea, string> = { groceries: "Groceries", cleaning: "Cleaning & supplies", maintenance: "Maintenance & home" };
export const SHOP_AREA: Record<ShopCategory, HouseholdArea> = {
  groceries: "groceries",
  produce: "groceries",
  meat_dairy: "groceries",
  kitchen: "groceries",
  cleaning: "cleaning",
  toiletries: "cleaning",
  laundry: "cleaning",
  personal_care: "cleaning",
  appliances: "maintenance",
  furniture: "maintenance",
  other: "maintenance",
};

export const PRIORITY3 = ["high", "medium", "low"] as const;
export type Priority3 = (typeof PRIORITY3)[number];

export const HOUSEHOLD_ROLES = ["owner", "member"] as const;
export type HouseholdRole = (typeof HOUSEHOLD_ROLES)[number];

// ---------------------------------------------------------------- lifestyle: travel

export const DESTINATION_STATUSES = ["dream", "planning", "booked", "visited"] as const;
export type DestinationStatus = (typeof DESTINATION_STATUSES)[number];
export const DESTINATION_STATUS_LABEL: Record<DestinationStatus, { label: string; tone: "violet" | "sky" | "orange" | "green" }> = {
  dream: { label: "Dream", tone: "violet" },
  planning: { label: "Planning", tone: "sky" },
  booked: { label: "Booked", tone: "orange" },
  visited: { label: "Visited", tone: "green" },
};
export const TRAVEL_EMOJIS = ["✈️", "🏝️", "🏔️", "🏙️", "🏛️", "🏜️", "🌋", "🗼", "🕌", "⛩️", "🦁", "🌊", "🚂", "🚗", "⛺", "🎿"];

/** What a trip's checklist line is: a plan for a day, something to pack, a document to sort, or a booking. */
export const TRIP_ITEM_KINDS = ["plan", "pack", "doc", "booking"] as const;
export type TripItemKind = (typeof TRIP_ITEM_KINDS)[number];

export const PACK_CATEGORIES = ["clothes", "toiletries", "documents", "electronics", "health", "other"] as const;
export type PackCategory = (typeof PACK_CATEGORIES)[number];
export const PACK_CATEGORY_LABEL: Record<PackCategory, string> = { clothes: "👕 Clothes", toiletries: "🧴 Toiletries", documents: "🛂 Documents", electronics: "🔌 Electronics", health: "💊 Health", other: "🎒 Other" };

export const DOC_KINDS = ["passport", "visa", "ticket", "booking", "insurance", "id", "other"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_KIND_LABEL: Record<DocKind, string> = { passport: "🛂 Passport", visa: "📄 Visa", ticket: "🎫 Ticket", booking: "🏨 Booking", insurance: "🛡️ Insurance", id: "🪪 ID card", other: "📎 Other" };

export const BOOKING_KINDS = ["flight", "stay", "transport", "activity", "food", "other"] as const;
export type BookingKind = (typeof BOOKING_KINDS)[number];
export const BOOKING_KIND_LABEL: Record<BookingKind, string> = { flight: "✈️ Flight", stay: "🏨 Stay", transport: "🚕 Transport", activity: "🎟️ Activity", food: "🍽️ Food", other: "📌 Other" };

/** A starting packing list, by trip length, that people tick or remove. */
export const PACKING_PRESET: { title: string; category: PackCategory }[] = [
  { title: "Passport or ID", category: "documents" },
  { title: "Tickets and bookings", category: "documents" },
  { title: "Phone charger", category: "electronics" },
  { title: "Power bank", category: "electronics" },
  { title: "Travel adapter", category: "electronics" },
  { title: "Toothbrush and toothpaste", category: "toiletries" },
  { title: "Sunscreen", category: "toiletries" },
  { title: "Medicines", category: "health" },
  { title: "Underwear and socks", category: "clothes" },
  { title: "T-shirts", category: "clothes" },
  { title: "Comfortable shoes", category: "clothes" },
  { title: "Light jacket", category: "clothes" },
  { title: "Reusable water bottle", category: "other" },
];

/** A starter grocery basket: amount per person per week (for "a grocery list for two weeks"). */
export const GROCERY_STAPLES: { name: string; category: (typeof SHOP_CATEGORIES)[number]; perPersonWeek: number; unit: string; minimum?: number }[] = [
  { name: "Teff injera", category: "groceries", perPersonWeek: 4, unit: "pcs" },
  { name: "Bread", category: "groceries", perPersonWeek: 1, unit: "loaves" },
  { name: "Rice", category: "groceries", perPersonWeek: 0.5, unit: "kg" },
  { name: "Pasta", category: "groceries", perPersonWeek: 0.25, unit: "kg" },
  { name: "Lentils (misir)", category: "groceries", perPersonWeek: 0.25, unit: "kg" },
  { name: "Cooking oil", category: "groceries", perPersonWeek: 0.25, unit: "l", minimum: 1 },
  { name: "Berbere", category: "groceries", perPersonWeek: 0.05, unit: "kg", minimum: 0.25 },
  { name: "Onions", category: "produce", perPersonWeek: 1, unit: "kg" },
  { name: "Tomatoes", category: "produce", perPersonWeek: 0.75, unit: "kg" },
  { name: "Potatoes", category: "produce", perPersonWeek: 0.75, unit: "kg" },
  { name: "Garlic", category: "produce", perPersonWeek: 0.1, unit: "kg", minimum: 0.25 },
  { name: "Bananas", category: "produce", perPersonWeek: 0.5, unit: "kg" },
  { name: "Leafy greens (gomen)", category: "produce", perPersonWeek: 0.5, unit: "kg" },
  { name: "Eggs", category: "meat_dairy", perPersonWeek: 4, unit: "pcs" },
  { name: "Milk", category: "meat_dairy", perPersonWeek: 1, unit: "l" },
  { name: "Chicken or meat", category: "meat_dairy", perPersonWeek: 0.4, unit: "kg" },
  { name: "Coffee beans", category: "groceries", perPersonWeek: 0.1, unit: "kg", minimum: 0.25 },
  { name: "Sugar", category: "groceries", perPersonWeek: 0.2, unit: "kg", minimum: 0.5 },
];
