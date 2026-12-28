import { z } from "zod";
import { HABIT_COLORS, HABIT_EMOJIS, HABIT_ROUTINES, HABIT_FREQUENCIES, HABIT_KINDS, HABIT_MEASURES } from "@/lib/constants";
import { hhmm, isoDate, optionalNumber, optionalUuid, trimmed } from "./common";

export const MAX_HABIT_VALUE = 100_000;

export const HabitSchema = z
  .object({
    title: trimmed(200).min(1, "Give the habit a name"),
    description: trimmed(2000).default(""),
    kind: z.enum(HABIT_KINDS).default("build"),
    emoji: z.enum(HABIT_EMOJIS).default("✨"),
    color: z.enum(HABIT_COLORS).default("orange"),
    routine: z.enum(HABIT_ROUTINES).default("anytime"),
    measure: z.enum(HABIT_MEASURES).default("check"),
    target: optionalNumber,
    unit: trimmed(30).default(""),
    frequency: z.enum(HABIT_FREQUENCIES).default("daily"),
    daysOfWeek: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .transform((v) => [...new Set((Array.isArray(v) ? v : v ? [v] : []).map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= 7).sort()),
    timesPerWeek: z.coerce.number().int("Must be a whole number").min(1, "At least once a week").max(7, "At most 7 times a week").default(3),
    startDate: isoDate,
    goalId: optionalUuid,
    /** "" or missing means no reminder. */
    reminderTime: z
      .union([z.literal(""), hhmm, z.null()])
      .optional()
      .transform((v) => v || null),
  })
  .superRefine((v, ctx) => {
    if (v.frequency === "specific_days" && !v.daysOfWeek.length) ctx.addIssue({ code: "custom", path: ["daysOfWeek"], message: "Pick at least one day" });
    if (v.kind === "quit" && v.frequency === "weekly") ctx.addIssue({ code: "custom", path: ["frequency"], message: "A habit to quit is tracked every day or on chosen days" });
    if (v.measure !== "check") {
      const t = v.target;
      if (t === null) ctx.addIssue({ code: "custom", path: ["target"], message: v.kind === "quit" ? "Set a daily limit (0 for none at all)" : "Set a daily target" });
      else if (t < 0 || t > MAX_HABIT_VALUE) ctx.addIssue({ code: "custom", path: ["target"], message: `Use a number from 0 to ${MAX_HABIT_VALUE}` });
      else if (t === 0 && v.kind === "build") ctx.addIssue({ code: "custom", path: ["target"], message: "The target must be more than 0" });
      if (v.measure === "amount" && !v.unit) ctx.addIssue({ code: "custom", path: ["unit"], message: "Name the unit, e.g. glasses or pages" });
    }
  })
  .transform((v) => ({
    ...v,
    daysOfWeek: v.frequency === "specific_days" ? v.daysOfWeek : [1, 2, 3, 4, 5, 6, 7],
    target: v.measure === "check" ? null : v.target,
    unit: v.measure === "amount" ? v.unit : "",
  }));
export type HabitInput = z.infer<typeof HabitSchema>;

/** done: mark the day good or not. value: the day's total for amount/duration habits. add: add to it. */
export const CheckinSchema = z.union([
  z.object({ habitId: z.string().uuid(), date: isoDate, done: z.boolean() }),
  z.object({ habitId: z.string().uuid(), date: isoDate, value: z.number().min(0).max(MAX_HABIT_VALUE).nullable() }),
  z.object({ habitId: z.string().uuid(), date: isoDate, add: z.number().min(-MAX_HABIT_VALUE).max(MAX_HABIT_VALUE) }),
]);
export type CheckinInput = z.infer<typeof CheckinSchema>;
