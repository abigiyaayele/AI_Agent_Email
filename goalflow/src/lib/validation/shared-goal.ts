import { z } from "zod";
import {
  DIRECTIONS,
  GOAL_CATEGORIES,
  GOAL_COLORS,
  GOAL_ICONS,
  GOAL_KINDS,
  GOAL_STATUSES,
  GOAL_VISIBILITIES,
  MAX_PARTICIPANTS,
} from "@/lib/constants";
import { isoDate, optionalNumber, trimmed } from "./common";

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
