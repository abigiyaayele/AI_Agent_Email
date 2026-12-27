import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { generateBreakdown } from "@/lib/domain/breakdown";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { getPreferences } from "@/server/services/account";
import { GoalError } from "@/server/services/goals";
import {
  acceptSuggestion,
  createSuggestion,
  dismissSuggestion,
  draftToApplyPlan,
  getSuggestion,
  goalPlanPayload,
  listSuggestions,
  SuggestionError,
} from "@/server/services/suggestions";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

async function draftFor(userId: string) {
  const prefs = await getPreferences(userId);
  const draft = generateBreakdown(
    {
      title: "Read 24 books",
      category: "education",
      outcome: "Read 24 books",
      unit: "books",
      direction: "increase",
      startValue: 0,
      targetValue: 24,
      startDate: "2026-01-01",
      targetDate: "2026-12-31",
      estimatedHours: 200,
      milestones: [{ title: "First 6 books", weight: 1 }],
      sessionsPerWeek: 5,
      sessionMinutes: 45,
      dailyAction: "Read 30 pages",
      weeksForMonths: 1,
    },
    prefs,
    "2026-01-01",
  );
  return createSuggestion(userId, {
    kind: "goal_plan",
    title: "Read 24 books",
    source: "rules",
    payload: { plan: draftToApplyPlan(draft, "education", "Read more"), workload: draft.workload, notes: [] },
  });
}

async function acceptPlan(userId: string, id: string, edited?: Parameters<typeof acceptSuggestion>[3]) {
  const res = await acceptSuggestion(userId, id, "UTC", edited);
  if (res.kind !== "goal_plan") throw new Error("expected a goal plan");
  return res;
}

const goalsOf = (userId: string) => db().select().from(s.goals).where(eq(s.goals.userId, userId));

describe("suggestions", () => {
  it("saves a proposal without creating any goals or tasks", async () => {
    const u = await makeUser();
    const sug = await draftFor(u.id);
    expect(sug.status).toBe("pending");
    expect(await goalsOf(u.id)).toHaveLength(0);
    expect(await db().select().from(s.tasks).where(eq(s.tasks.userId, u.id))).toHaveLength(0);
    expect((await listSuggestions(u.id)).map((r) => r.id)).toEqual([sug.id]);
  });

  it("applies the plan only on accept and records what it created", async () => {
    const u = await makeUser();
    const sug = await draftFor(u.id);
    const res = await acceptPlan(u.id, sug.id);
    expect((await goalsOf(u.id)).length).toBe(res.goals);
    const row = await getSuggestion(u.id, sug.id);
    expect(row!.status).toBe("accepted");
    expect(row!.decidedAt).not.toBeNull();
    expect(row!.result).toMatchObject({ rootId: res.rootId, edited: false });
    // A second accept is refused, so a double click can't create the plan twice.
    await expect(acceptSuggestion(u.id, sug.id, "UTC")).rejects.toBeInstanceOf(SuggestionError);
    expect((await goalsOf(u.id)).length).toBe(res.goals);
  });

  it("uses the person's edits when they review before accepting", async () => {
    const u = await makeUser();
    const sug = await draftFor(u.id);
    const stored = goalPlanPayload((await getSuggestion(u.id, sug.id))!);
    const edited = { ...stored.plan, goals: stored.plan.goals.map((g) => (g.parentKey === null ? { ...g, title: "Read 30 books" } : g)), tasks: [] };
    const res = await acceptPlan(u.id, sug.id, edited);
    expect(res.tasks).toBe(0);
    const [root] = await db().select().from(s.goals).where(eq(s.goals.id, res.rootId));
    expect(root!.title).toBe("Read 30 books");
  });

  it("leaves the suggestion pending when applying fails", async () => {
    const u = await makeUser();
    const sug = await draftFor(u.id);
    const stored = goalPlanPayload((await getSuggestion(u.id, sug.id))!);
    const broken = { ...stored.plan, goals: stored.plan.goals.map((g) => ({ ...g, include: g.level !== "quarter" })) };
    await expect(acceptSuggestion(u.id, sug.id, "UTC", broken)).rejects.toBeInstanceOf(GoalError);
    expect((await getSuggestion(u.id, sug.id))!.status).toBe("pending");
    expect(await goalsOf(u.id)).toHaveLength(0);
  });

  it("dismisses without creating anything, and can't be accepted afterwards", async () => {
    const u = await makeUser();
    const sug = await draftFor(u.id);
    await dismissSuggestion(u.id, sug.id);
    expect((await getSuggestion(u.id, sug.id))!.status).toBe("dismissed");
    await expect(acceptSuggestion(u.id, sug.id, "UTC")).rejects.toBeInstanceOf(SuggestionError);
    expect(await goalsOf(u.id)).toHaveLength(0);
  });

  it("never lets one user see or accept another user's suggestion", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const sug = await draftFor(a.id);
    expect(await getSuggestion(b.id, sug.id)).toBeNull();
    expect(await listSuggestions(b.id)).toHaveLength(0);
    await expect(acceptSuggestion(b.id, sug.id, "UTC")).rejects.toBeInstanceOf(SuggestionError);
    await expect(dismissSuggestion(b.id, sug.id)).rejects.toBeInstanceOf(SuggestionError);
    expect((await getSuggestion(a.id, sug.id))!.status).toBe("pending");
    expect(await goalsOf(b.id)).toHaveLength(0);
  });
});
