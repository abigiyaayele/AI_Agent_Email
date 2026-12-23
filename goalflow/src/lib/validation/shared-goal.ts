import { z } from "zod";
import {
  DIRECTIONS,
  GOAL_CATEGORIES,
  GOAL_COLORS,
  GOAL_ICONS,
  GOAL_KINDS,
  GOAL_STATUSES,
  GOAL_VISIBILITIES,
  COMMENT_MAX,
  JOINT_MODES,
  MAX_PARTICIPANTS,
  REACTION_EMOJIS,
  PRIORITIES,
  COLLAB_EVENTS,
  COLLAB_FREQUENCIES,
  MILESTONE_KINDS,
} from "@/lib/constants";
import { REPEAT_OPTIONS } from "@/lib/domain/shared-goals";
import { hhmm, isoDate, optionalInt, optionalNumber, optionalUuid, trimmed, uuid } from "./common";

/** Progress methods a goal made in the guided flow can use (child-goal roll-up is for the hierarchy only). */
export const TOGETHER_METRICS = ["numeric", "milestones", "tasks"] as const;

const email = z.string().trim().toLowerCase().email("Enter a valid email address").max(320);

/** Emails typed as a list, or separated by commas, spaces or new lines. */
export const EmailList = z
  .union([z.array(z.string()), z.string()])
  .transform((v) => (Array.isArray(v) ? v : v.split(/[\s,;]+/)).map((e) => e.trim()).filter(Boolean))
  .pipe(z.array(email).max(20, "Invite up to 20 people at a time"))
  .transform((list) => [...new Set(list)]);

const goalFields = {
  title: trimmed(200).min(1, "Give the goal a name"),
  description: trimmed(5000).default(""),
  purpose: trimmed(2000).default(""),
  successCriteria: trimmed(2000).default(""),
  category: z.enum(GOAL_CATEGORIES),
  icon: z.enum(GOAL_ICONS).default("target"),
  color: z.enum(GOAL_COLORS).default("teal"),
  visibility: z.enum(GOAL_VISIBILITIES).default("everyone"),
  startDate: isoDate,
  targetDate: isoDate,
  metricType: z.enum(TOGETHER_METRICS),
  unit: trimmed(40).default(""),
  direction: z.enum(DIRECTIONS).default("increase"),
  startValue: optionalNumber.transform((v) => v ?? 0),
  targetValue: optionalNumber,
};

type GoalShape = { startDate: string; targetDate: string; metricType: string; targetValue: number | null; startValue: number; direction: string };
function refineGoal<T extends z.ZodType<GoalShape>>(schema: T) {
  return schema
    .refine((g) => g.targetDate >= g.startDate, { path: ["targetDate"], message: "Target date must be on or after the start date" })
    .refine((g) => g.metricType !== "numeric" || g.targetValue !== null, { path: ["targetValue"], message: "A measurable goal needs a target value" })
    .refine(
      (g) =>
        g.metricType !== "numeric" ||
        g.targetValue === null ||
        (g.direction === "increase" ? g.targetValue > g.startValue : g.targetValue < g.startValue),
      { path: ["targetValue"], message: "The target must be above the starting value (or below it, for goals where less is better)" },
    );
}

export const TogetherGoalSchema = refineGoal(
  z.object({
    ...goalFields,
    kind: z.enum(GOAL_KINDS),
    milestones: z
      .array(z.object({ title: trimmed(200).min(1, "Name the milestone"), dueDate: isoDate.nullable().or(z.literal("").transform(() => null)) }))
      .max(20)
      .default([]),
    invites: EmailList.default([]),
  }),
).refine((g) => g.kind !== "couple" || g.invites.length <= 1, { path: ["invites"], message: "A couples goal is for two people: invite your partner only" })
  .refine((g) => g.kind !== "personal" || g.invites.length === 0, { path: ["invites"], message: "Choose a shared goal type to invite people" })
  .refine((g) => g.invites.length < MAX_PARTICIPANTS, { path: ["invites"], message: `A goal can have up to ${MAX_PARTICIPANTS} people` });
export type TogetherGoalInput = z.infer<typeof TogetherGoalSchema>;

export const SharedGoalSettingsSchema = refineGoal(
  z.object({
    ...goalFields,
    status: z.enum(GOAL_STATUSES),
    version: z.coerce.number().int().min(1),
  }),
);
export type SharedGoalSettings = z.infer<typeof SharedGoalSettingsSchema>;

export const InviteSchema = z.object({
  emails: EmailList.refine((l) => l.length > 0, "Add at least one email address"),
  role: z.enum(["admin", "member"]).default("member"),
});

export const InviteLinkSchema = z.object({
  maxUses: z.coerce.number().int().min(1).max(100).default(10),
  days: z.coerce.number().int().min(1).max(30).default(7),
});

// ---------------------------------------------------------------- shared tasks

const optionalDate = isoDate.optional().or(z.literal("")).transform((v) => v || null);
const optionalTime = hhmm.optional().or(z.literal("")).transform((v) => v || null);
const duration = optionalInt.refine((v) => v === null || (v >= 5 && v <= 24 * 60), "Use 5 minutes to 24 hours");

const taskBase = {
  title: trimmed(300).min(1, "Give the task a title"),
  description: trimmed(5000).default(""),
  priority: z.enum(PRIORITIES).default("medium"),
  milestoneId: optionalUuid,
  /** The day it's for, in the creator's time zone. Empty means "any time". */
  date: optionalDate,
  /** Optional start time on that day. */
  time: optionalTime,
  durationMinutes: duration,
};

const timeNeedsDate = (t: { date: string | null; time: string | null }) => !t.time || t.date;

/** A task added to a shared goal from the goal's Tasks tab. */
export const SharedTaskSchema = z
  .object({
    ...taskBase,
    /** Who does it. More than one person makes it a joint task. */
    assignees: z.array(uuid).min(1, "Choose who does it").max(MAX_PARTICIPANTS),
    jointMode: z.enum(JOINT_MODES).default("all"),
    repeat: z.enum(REPEAT_OPTIONS).default("none"),
    repeatDays: z.array(z.coerce.number().int().min(1).max(7)).max(7).default([]),
    repeatUntil: optionalDate,
  })
  .refine(timeNeedsDate, { path: ["date"], message: "Pick a day for a task with a time" })
  .refine((t) => t.repeat === "none" || (t.date && t.time), { path: ["time"], message: "Repeating tasks need a day and a time" })
  .refine((t) => !t.repeatUntil || !t.date || t.repeatUntil >= t.date, { path: ["repeatUntil"], message: "End the repeat on or after the first day" });
export type SharedTaskInput = z.infer<typeof SharedTaskSchema>;

/** Changing a shared task. Who does it is changed separately (reassign). */
export const SharedTaskEditSchema = z.object(taskBase).refine(timeNeedsDate, { path: ["date"], message: "Pick a day for a task with a time" });
export type SharedTaskEditInput = z.infer<typeof SharedTaskEditSchema>;

export const BoardQuerySchema = z.object({
  view: z.enum(["day", "week"]).catch("day"),
  date: isoDate.optional().catch(undefined),
});

// ---------------------------------------------------------------- collaboration

export const CommentSchema = z.object({
  body: trimmed(COMMENT_MAX + 1)
    .min(1, "Write something first")
    .max(COMMENT_MAX, `Keep it under ${COMMENT_MAX} characters`),
});
export const ReactionSchema = z.enum(REACTION_EMOJIS);

// ---------------------------------------------------------------- milestones and notifications

/** A milestone (a checkpoint with an optional date) or a monthly objective, added from the Milestones tab. */
export const SharedMilestoneSchema = z
  .object({
    kind: z.enum(MILESTONE_KINDS).default("milestone"),
    title: trimmed(200).min(1, "Name it"),
    dueDate: isoDate.optional().or(z.literal("")).transform((v) => v || null),
    /** YYYY-MM, for objectives. */
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a month")
      .optional()
      .or(z.literal(""))
      .transform((v) => v || null),
    assigneeId: optionalUuid,
    targetValue: optionalNumber.refine((v) => v === null || (v > 0 && v < 1e12), "Use a positive number"),
    weight: optionalNumber.transform((v) => v ?? 1).refine((v) => v > 0 && v <= 1000, "Weight must be positive"),
  })
  .refine((m) => m.kind !== "objective" || m.month, { path: ["month"], message: "Pick the month this objective is for" });
export type SharedMilestoneInput = z.infer<typeof SharedMilestoneSchema>;

/** The notification settings form: one choice per event kind. Missing kinds keep their setting. */
export const CollabPreferencesSchema = z.partialRecord(z.enum(COLLAB_EVENTS), z.enum(COLLAB_FREQUENCIES));
