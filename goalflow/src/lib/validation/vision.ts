import { z } from "zod";
import { HABIT_COLORS, MAX_VISION_ITEMS } from "@/lib/constants";
import { trimmed } from "./common";

export const VisionSchema = z.object({
  word: trimmed(40).default(""),
  intention: trimmed(600).default(""),
  color: z.enum(HABIT_COLORS).default("violet"),
  items: z
    .array(z.object({ emoji: trimmed(16).default("✨"), text: trimmed(80) }))
    .max(MAX_VISION_ITEMS, `Up to ${MAX_VISION_ITEMS} tiles`)
    .default([])
    .transform((items) => items.filter((i) => i.text).map((i) => ({ emoji: i.emoji || "✨", text: i.text }))),
});
export type VisionInput = z.infer<typeof VisionSchema>;
