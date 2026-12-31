import "server-only";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { ASSISTANT_PROMPTS } from "@/lib/assistant-prompts";
import { dueRoutines, ROUTINE_LABEL, type AiRoutineId } from "@/lib/domain/ai-routines";
import { formatDate, todayIn } from "@/lib/domain/periods";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { deliverNotification } from "@/server/notifications/deliver";
import { forgetUser } from "@/server/auth/auth-cache";
import { audit } from "./audit";
import { sendChatMessage } from "./assistant-chat";

/**
 * AI routines: the morning plan and the weekly check-in, run on a timer without a chat.
 *
 * - The person approves each routine once, by turning it on in Settings.
 * - Each run checks the person's settings as they are at that moment (the AI switch and the routine
 *   itself), then asks the same assistant as the chat through the same MCP gate, with a fresh
 *   short-lived token that is revoked when the run ends.
 * - The assistant can only read and propose: plans are saved as pending suggestions and nothing
 *   changes until the person presses Accept.
 * - A scheduled run is claimed with a unique key (person, routine, local date), so several
 *   schedulers running at once never run it twice.
 */
const PROMPT: Record<AiRoutineId, string> = {
  morning_plan: ASSISTANT_PROMPTS.plan_my_day.text,
  weekly_checkin: ASSISTANT_PROMPTS.weekly_review.text,
};

/** A run still "running" after this long was cut off (a crash or a timeout) and is marked failed. */
const STALE_MS = 30 * 60_000;

export class RoutineError extends Error {}

export type RoutineSettings = { aiEnabled: boolean; aiMorningPlan: boolean; aiWeeklyCheckin: boolean };

export async function updateRoutineSettings(userId: string, input: RoutineSettings) {
  await db().transaction(async (tx) => {
    await tx.update(s.userPreferences).set(input).where(eq(s.userPreferences.userId, userId));
    await audit(tx, userId, "preferences", null, "preferences.ai_updated", input);
  });
  forgetUser(userId);
}

export function listRoutineRuns(userId: string, limit = 8) {
  return db().select().from(s.aiRoutineRuns).where(eq(s.aiRoutineRuns.userId, userId)).orderBy(desc(s.aiRoutineRuns.startedAt)).limit(limit);
}

function titleFor(routine: AiRoutineId, localDate: string) {
  return routine === "morning_plan" ? `Morning plan · ${formatDate(localDate, "ccc d LLL")}` : `Weekly check-in · ${formatDate(localDate, "d LLL yyyy")}`;
}

/** Runs one claimed routine and records the outcome. Never throws. */
async function execute(run: s.AiRoutineRun): Promise<s.AiRoutineRun> {
  const finish = async (patch: Partial<s.AiRoutineRun>) => {
    const [row] = await db()
      .update(s.aiRoutineRuns)
      .set({ ...patch, finishedAt: new Date() })
      .where(eq(s.aiRoutineRuns.id, run.id))
      .returning();
    return row!;
  };
  try {
    // The owner's settings as they are now, not when the routine was turned on.
    const [found] = await db()
      .select({ user: { id: s.users.id, name: s.users.name }, prefs: s.userPreferences })
      .from(s.users)
      .innerJoin(s.userPreferences, eq(s.userPreferences.userId, s.users.id))
      .where(eq(s.users.id, run.userId));
    if (!found) return finish({ status: "skipped", error: "The account no longer exists." });
    const { user, prefs } = found;
    if (!prefs.aiEnabled) return finish({ status: "skipped", error: "The AI is turned off in Settings." });
    const stillOn = run.routine === "morning_plan" ? prefs.aiMorningPlan : prefs.aiWeeklyCheckin;
    if (run.trigger === "schedule" && !stillOn) return finish({ status: "skipped", error: "The routine was turned off." });

    const res = await sendChatMessage(user, prefs, null, PROMPT[run.routine], { caller: "routine", title: titleFor(run.routine, run.localDate) });
    const ids = res.reply.suggestionIds;
    const done = await finish({ status: "done", source: res.reply.source, conversationId: res.conversationId, suggestionIds: ids });

    const label = ROUTINE_LABEL[run.routine];
    const [n] = await db()
      .insert(s.notifications)
      .values({
        userId: user.id,
        fireKey: `routine:${run.id}`,
        title: `Your ${label.toLowerCase()} is ready`,
        body: ids.length
          ? `${ids.length === 1 ? "A suggestion is" : `${ids.length} suggestions are`} waiting for you. Nothing changes until you press Accept.`
          : "Open it to read what the assistant found.",
        url: `/chat?c=${res.conversationId}`,
        deliveredChannels: ["in_app"],
      })
      .onConflictDoNothing({ target: s.notifications.fireKey })
      .returning();
    if (n) await deliverNotification(n, ["in_app", "push"]).catch(() => {});
    return done;
  } catch (err) {
    console.error(`[ai-routines] ${run.routine} failed`, err);
    return finish({ status: "failed", error: "The assistant could not finish this run." });
  }
}

/**
 * Starts every routine that is due, at most `limit` per call, one after another. Called by the
 * worker, the in-process scheduler and /api/cron/reminders. Returns how many ran.
 */
export async function runDueAiRoutines(now = new Date(), limit = 10): Promise<number> {
  // Runs cut off by a crash or a timeout would otherwise show "running" forever.
  await db()
    .update(s.aiRoutineRuns)
    .set({ status: "failed", error: "The run stopped before it finished.", finishedAt: now })
    .where(and(eq(s.aiRoutineRuns.status, "running"), lt(s.aiRoutineRuns.startedAt, new Date(now.getTime() - STALE_MS))));

  const people = await db()
    .select()
    .from(s.userPreferences)
    .where(and(eq(s.userPreferences.aiEnabled, true), or(eq(s.userPreferences.aiMorningPlan, true), eq(s.userPreferences.aiWeeklyCheckin, true))));
  const due = people.flatMap((p) => dueRoutines(p, now).map((d) => ({ userId: p.userId, ...d })));
  if (!due.length) return 0;

  // Skip what already ran today without a write per person on every tick.
  const already = await db()
    .select({ userId: s.aiRoutineRuns.userId, routine: s.aiRoutineRuns.routine, localDate: s.aiRoutineRuns.localDate })
    .from(s.aiRoutineRuns)
    .where(
      and(
        eq(s.aiRoutineRuns.trigger, "schedule"),
        inArray(s.aiRoutineRuns.userId, [...new Set(due.map((d) => d.userId))]),
        inArray(s.aiRoutineRuns.localDate, [...new Set(due.map((d) => d.localDate))]),
      ),
    );
  const seen = new Set(already.map((r) => `${r.userId}:${r.routine}:${r.localDate}`));
  let ran = 0;
  for (const d of due) {
    if (ran >= limit) break;
    if (seen.has(`${d.userId}:${d.routine}:${d.localDate}`)) continue;
    const [claimed] = await db()
      .insert(s.aiRoutineRuns)
      .values({ userId: d.userId, routine: d.routine, localDate: d.localDate, trigger: "schedule", startedAt: now })
      .onConflictDoNothing({ target: [s.aiRoutineRuns.userId, s.aiRoutineRuns.routine, s.aiRoutineRuns.localDate], where: sql`trigger = 'schedule'` })
      .returning();
    if (!claimed) continue; // another scheduler took it
    await execute(claimed);
    ran++;
  }
  return ran;
}

/** "Run now" from Settings. Needs the AI switch on, not the routine itself; at most one at a time. */
export async function runRoutineNow(userId: string, routine: AiRoutineId, prefs: { aiEnabled: boolean; timezone: string }, now = new Date()) {
  if (!prefs.aiEnabled) throw new RoutineError("Turn the AI on first.");
  const [busy] = await db()
    .select({ id: s.aiRoutineRuns.id })
    .from(s.aiRoutineRuns)
    .where(and(eq(s.aiRoutineRuns.userId, userId), eq(s.aiRoutineRuns.status, "running"), sql`${s.aiRoutineRuns.startedAt} > ${new Date(now.getTime() - STALE_MS)}`));
  if (busy) throw new RoutineError("A routine is already running. Try again in a minute.");
  const [run] = await db()
    .insert(s.aiRoutineRuns)
    .values({ userId, routine, localDate: todayIn(prefs.timezone, now), trigger: "manual", startedAt: now })
    .returning();
  return execute(run!);
}
