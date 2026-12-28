"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/validation/common";
import { VisionSchema } from "@/lib/validation/vision";
import { requireAuth } from "@/server/auth/session";
import { saveYearVision } from "@/server/services/vision";

const Year = z.number().int().min(2000).max(2200);

export async function saveYearVisionAction(year: number, input: unknown): Promise<ActionResult> {
  const { user } = await requireAuth();
  const y = Year.safeParse(year);
  const parsed = VisionSchema.safeParse(input);
  if (!y.success || !parsed.success) return { ok: false, error: parsed.error?.issues[0]?.message ?? "Invalid year." };
  await saveYearVision(user.id, y.data, parsed.data);
  revalidatePath("/plan/year");
  revalidatePath("/dashboard");
  return { ok: true, message: "Saved." };
}
