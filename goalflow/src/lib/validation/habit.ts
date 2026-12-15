import { z } from "zod";
import { HABIT_FREQUENCIES } from "@/lib/constants";
import { isoDate, optionalUuid, trimmed } from "./common";

export const HabitSchema = z
  .object({
    title: trimmed(200).min(1, "Give the habit a name"),
    description: trimmed(2000).default(""),
    frequency: z.enum(HABIT_FREQUENCIES).default("daily"),
    daysOfWeek: z
      .union([z.string(), z.array(z.string())])
      .optional()
      .transform((v) => [...new Set((Array.isArray(v) ? v : v ? [v] : []).map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= 7).sort()),
    timesPerWeek: z.coerce.number().int("Must be a whole number").min(1, "At least once a week").max(7, "At most 7 times a week").default(3),
    startDate: isoDate,
    goalId: optionalUuid,
  })
  .superRefine((v, ctx) => {
    if (v.frequency === "specific_days" && !v.daysOfWeek.length) ctx.addIssue({ code: "custom", path: ["daysOfWeek"], message: "Pick at least one day" });
  })
  .transform((v) => ({ ...v, daysOfWeek: v.frequency === "specific_days" ? v.daysOfWeek : [1, 2, 3, 4, 5, 6, 7] }));
export type HabitInput = z.infer<typeof HabitSchema>;

export const CheckinSchema = z.object({ habitId: z.string().uuid(), date: isoDate, done: z.boolean() });
