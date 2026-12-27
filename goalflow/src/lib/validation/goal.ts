import { z } from "zod";
import { DIRECTIONS, GOAL_CATEGORIES, GOAL_LEVELS, GOAL_STATUSES, METRIC_TYPES, PRIORITIES } from "@/lib/constants";
import { isoDate, optionalNumber, optionalUuid, trimmed } from "./common";

export const GoalSchema = z
  .object({
    title: trimmed(200).min(1, "Give the goal a name"),
    description: trimmed(5000).default(""),
    level: z.enum(GOAL_LEVELS),
    parentId: optionalUuid,
    category: z.enum(GOAL_CATEGORIES),
    startDate: isoDate,
    targetDate: isoDate,
    metricType: z.enum(METRIC_TYPES),
    unit: trimmed(40).default(""),
    direction: z.enum(DIRECTIONS).default("increase"),
    startValue: optionalNumber.transform((v) => v ?? 0),
    targetValue: optionalNumber,
    currentValue: optionalNumber.transform((v) => v ?? 0),
    priority: z.enum(PRIORITIES).default("medium"),
    status: z.enum(GOAL_STATUSES).default("active"),
    estimatedHours: optionalNumber.refine((v) => v === null || (v >= 0 && v <= 100000), "Must be between 0 and 100000"),
    weight: optionalNumber.transform((v) => v ?? 1).refine((v) => v >= 0 && v <= 1000, "Weight must be between 0 and 1000"),
  })
  .refine((g) => g.targetDate >= g.startDate, { path: ["targetDate"], message: "Target date must be on or after the start date" })
  .refine((g) => g.metricType !== "numeric" || g.targetValue !== null, {
    path: ["targetValue"],
    message: "A measurable goal needs a target value",
  })
  .refine((g) => g.metricType !== "numeric" || g.targetValue !== g.startValue, {
    path: ["targetValue"],
    message: "Target must differ from the starting value",
  })
  .refine(
    (g) =>
      g.metricType !== "numeric" ||
      g.targetValue === null ||
      (g.direction === "increase" ? g.targetValue > g.startValue : g.targetValue < g.startValue),
    { path: ["direction"], message: "Direction does not match start and target values" },
  );
export type GoalInput = z.infer<typeof GoalSchema>;

export const MilestoneSchema = z.object({
  title: trimmed(200).min(1, "Name the milestone"),
  dueDate: isoDate.optional().or(z.literal("")).transform((v) => v || null),
  weight: optionalNumber.transform((v) => v ?? 1).refine((v) => v > 0 && v <= 1000, "Weight must be positive"),
});

export const ProgressUpdateSchema = z.object({
  value: z.coerce.number().refine(Number.isFinite, "Enter a number"),
  note: trimmed(500).optional().default(""),
});

/** An empty form field ("" or null) or a positive number; 0 also means "not given". */
const optionalPositive = (max: number, msg = "Must be a positive number") =>
  optionalNumber.transform((v) => (v === 0 ? null : v)).refine((v) => v === null || (v > 0 && v <= max), msg);
const optionalDate = isoDate.optional().nullable().or(z.literal("")).transform((v) => v || null);

/** An optional item in a goal, e.g. a book. Every field may be left out. */
export const PlanItemSchema = z
  .object({
    key: z.string().max(100).optional(),
    title: trimmed(200).default(""),
    creator: trimmed(200).default(""),
    size: optionalPositive(100000, "Pages must be a positive number"),
    startDate: optionalDate,
    endDate: optionalDate,
    priority: z.enum(PRIORITIES).default("medium"),
  })
  .refine((i) => !i.startDate || !i.endDate || i.endDate >= i.startDate, { path: ["endDate"], message: "Finish date must be on or after the start date" });
export type PlanItemRequest = z.infer<typeof PlanItemSchema>;

/** Preferences that shape the breakdown. All of them are optional. */
export const PlanPreferencesSchema = z.object({
  sizeUnit: trimmed(40).default(""),
  /** Minutes per day, e.g. 30 minutes of reading. */
  sessionMinutes: optionalPositive(480, "Minutes must be between 5 and 480")
    .refine((v) => v === null || (v >= 5 && Number.isInteger(v)), "Use whole minutes between 5 and 480"),
  /** Preferred days, ISO weekday 1 (Monday) … 7 (Sunday). Empty means the working days in Settings. */
  activeDays: z.array(z.coerce.number().int().min(1).max(7)).max(7).default([]),
  finishBy: optionalDate,
  /** Amount per day, e.g. 20 pages. */
  sizePerDay: optionalPositive(10000),
  weeksForMonths: z.coerce.number().int().min(0).max(3).default(1),
  includeHalves: z.boolean().default(false),
  dailyAction: trimmed(200).default(""),
  estimatedHours: optionalPositive(10000, "Hours must be between 1 and 10000"),
});
export type PlanPreferences = z.infer<typeof PlanPreferencesSchema>;

export const BreakdownSchema = z
  .object({
    title: trimmed(200).min(1, "Name your goal"),
    description: trimmed(5000).default(""),
    category: z.enum(GOAL_CATEGORIES),
    /** What success looks like. Optional: the goal's name is used when it's empty. */
    outcome: trimmed(500).default(""),
    unit: trimmed(40).min(1, "What will you measure? e.g. books, kg, $"),
    direction: z.enum(DIRECTIONS),
    startValue: z.coerce.number().default(0),
    targetValue: z.coerce.number(),
    startDate: isoDate,
    targetDate: isoDate,
    milestones: z.array(z.object({ title: trimmed(200).min(1), weight: z.coerce.number().positive().max(1000) })).max(20).default([]),
    /** Legacy field from older clients; preferred days replace it. */
    sessionsPerWeek: z.coerce.number().int().min(0).max(21).optional(),
    items: z.array(PlanItemSchema).max(100).default([]),
    useAi: z.boolean().default(false),
    ...PlanPreferencesSchema.shape,
  })
  .refine((b) => b.targetDate > b.startDate, { path: ["targetDate"], message: "Target date must be after the start date" })
  .refine((b) => b.targetValue !== b.startValue, { path: ["targetValue"], message: "Target must differ from the starting value" })
  .refine((b) => (b.direction === "increase" ? b.targetValue > b.startValue : b.targetValue < b.startValue), {
    path: ["direction"],
    message: "Direction does not match start and target values",
  })
  .refine((b) => !b.finishBy || (b.finishBy >= b.startDate && b.finishBy <= b.targetDate), {
    path: ["finishBy"],
    message: "The completion date must be between the start and target dates",
  })
  .refine((b) => b.items.length === 0 || b.direction === "increase", { path: ["items"], message: "Items can only be listed for goals that count up" })
  .refine((b) => b.items.length <= Math.max(0, b.targetValue - b.startValue), {
    path: ["items"],
    message: "You listed more items than the goal's target. Remove some or raise the target.",
  })
  .refine((b) => b.items.every((i) => (!i.startDate || (i.startDate >= b.startDate && i.startDate <= b.targetDate)) && (!i.endDate || (i.endDate >= b.startDate && i.endDate <= b.targetDate))), {
    path: ["items"],
    message: "Item dates must fall between the goal's start and target dates",
  });
export type BreakdownRequest = z.infer<typeof BreakdownSchema>;

/** The reviewed plan the user approves. Keys link drafts together before ids exist. */
export const ApplyPlanSchema = z.object({
  category: z.enum(GOAL_CATEGORIES),
  description: trimmed(5000).default(""),
  goals: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        parentKey: z.string().max(100).nullable(),
        level: z.enum(GOAL_LEVELS),
        title: trimmed(200).min(1),
        description: trimmed(2000).default(""),
        startDate: isoDate,
        targetDate: isoDate,
        startValue: z.number(),
        targetValue: z.number(),
        unit: trimmed(40),
        direction: z.enum(DIRECTIONS),
        estimatedHours: z.number().min(0).max(100000),
        metricType: z.enum(["numeric", "tasks"]).default("numeric"),
        include: z.boolean(),
      }),
    )
    .min(1)
    .max(200),
  milestones: z.array(z.object({ title: trimmed(200).min(1), weight: z.number().positive() })).max(20),
  /** Named items (books) with their planned dates. */
  items: z
    .array(
      z.object({
        key: z.string().min(1).max(100),
        title: trimmed(200).min(1),
        creator: trimmed(200).default(""),
        size: z.number().positive().nullable().default(null),
        sizeUnit: trimmed(40).default(""),
        startDate: isoDate.nullable().default(null),
        dueDate: isoDate.nullable().default(null),
        fixedDates: z.boolean().default(false),
        priority: z.enum(PRIORITIES).default("medium"),
      }),
    )
    .max(100)
    .default([]),
  /** Preferences the plan was built with, kept so it can be recalculated later. */
  settings: PlanPreferencesSchema.partial().nullable().default(null),
  tasks: z
    .array(
      z.object({
        key: z.string().max(100),
        goalKey: z.string().max(100),
        title: trimmed(200).min(1),
        date: isoDate,
        estimatedMinutes: z.number().int().min(5).max(720).nullable(),
        priority: z.enum(PRIORITIES),
        amount: z.number().min(0).nullable().default(null),
        itemKey: z.string().max(100).nullable().default(null),
        include: z.boolean(),
      }),
    )
    .max(150),
});
export type ApplyPlan = z.infer<typeof ApplyPlanSchema>;

/** Add or edit an item (e.g. a book) on a planned goal. */
export const ItemSchema = z.object({
  title: trimmed(200).default(""),
  creator: trimmed(200).default(""),
  size: optionalPositive(100000, "Pages must be a positive number"),
  startDate: optionalDate,
  dueDate: optionalDate,
  priority: z.enum(PRIORITIES).default("medium"),
});

export const ItemProgressSchema = z.object({
  /** Amount done so far, e.g. pages read. Empty goes back to counting finished tasks. */
  progress: optionalNumber.refine((v) => v === null || (v >= 0 && v <= 100000), "Enter 0 or more"),
});
