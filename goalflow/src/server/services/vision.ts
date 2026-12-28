import { and, eq } from "drizzle-orm";
import type { VisionInput } from "@/lib/validation/vision";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";

/** The person's word of the year and vision board for one calendar year, or null if not set. */
export async function getYearVision(userId: string, year: number) {
  const [v] = await db()
    .select()
    .from(s.yearVisions)
    .where(and(eq(s.yearVisions.userId, userId), eq(s.yearVisions.year, year)));
  return v ?? null;
}

export async function saveYearVision(userId: string, year: number, input: VisionInput) {
  const [v] = await db()
    .insert(s.yearVisions)
    .values({ userId, year, ...input })
    .onConflictDoUpdate({ target: [s.yearVisions.userId, s.yearVisions.year], set: { ...input, updatedAt: new Date() } })
    .returning();
  return v!;
}
