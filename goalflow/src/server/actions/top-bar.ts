"use server";

import { and, desc, eq, ilike, isNull, or } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SUGGESTION_KIND_LABEL } from "@/lib/constants";
import { formatInstant } from "@/lib/domain/periods";
import { features } from "@/lib/env";
import type { ActionResult } from "@/lib/validation/common";
import { rateLimit } from "@/server/auth/rate-limit";
import { requireAuth } from "@/server/auth/session";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { sendChatMessage } from "@/server/services/assistant-chat";
import { ChatError } from "@/server/services/chat";
import { listSuggestions } from "@/server/services/suggestions";

/**
 * Data for the bar at the top of every page: the latest notifications and pending suggestions
 * for its drop-downs, a quick search, and the Ask panel's chat. Lists load when a drop-down
 * opens, so pages don't pay for them up front.
 */

export type BarNotification = {
  id: string;
  title: string;
  body: string;
  url: string | null;
  when: string;
  read: boolean;
};
export type BarSuggestion = {
  id: string;
  title: string;
  kind: string;
  when: string;
  href: string;
};
export type SearchHit = {
  id: string;
  title: string;
  href: string;
  type: "Goal" | "Task" | "Note";
};
export type AskMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  suggestions: number;
};

export async function barNotificationsAction(): Promise<BarNotification[]> {
  const { user, prefs } = await requireAuth();
  const rows = await db()
    .select()
    .from(s.notifications)
    .where(and(eq(s.notifications.userId, user.id), isNull(s.notifications.dismissedAt)))
    .orderBy(desc(s.notifications.createdAt))
    .limit(8);
  return rows.map((n) => ({
    id: n.id,
    title: n.title,
    body: n.body,
    url: n.url,
    when: formatInstant(n.createdAt, prefs.timezone, "EEE d LLL, HH:mm"),
    read: Boolean(n.readAt),
  }));
}

export async function barSuggestionsAction(): Promise<BarSuggestion[]> {
  const { user, prefs } = await requireAuth();
  const rows = await listSuggestions(user.id, ["pending"], 6);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    kind: SUGGESTION_KIND_LABEL[r.kind],
    when: formatInstant(r.createdAt, prefs.timezone, "EEE d LLL"),
    // Goal plans are reviewed and edited on their own page; everything else on the Suggestions page.
    href: r.kind === "goal_plan" ? `/goals/plan?suggestion=${r.id}` : "/suggestions",
  }));
}

const Query = z.string().trim().min(2).max(100);

/** Title search over the person's own goals, tasks and notes. */
export async function searchAction(q: string): Promise<SearchHit[]> {
  const { user } = await requireAuth();
  const parsed = Query.safeParse(q);
  if (!parsed.success) return [];
  const like = `%${parsed.data.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const [goals, tasks, notes] = await Promise.all([
    db()
      .select({ id: s.goals.id, title: s.goals.title })
      .from(s.goals)
      .where(and(eq(s.goals.userId, user.id), ilike(s.goals.title, like)))
      .orderBy(desc(s.goals.updatedAt))
      .limit(5),
    db()
      .select({ id: s.tasks.id, title: s.tasks.title })
      .from(s.tasks)
      .where(and(eq(s.tasks.userId, user.id), ilike(s.tasks.title, like)))
      .orderBy(desc(s.tasks.updatedAt))
      .limit(5),
    db()
      .select({ id: s.notes.id, title: s.notes.title, body: s.notes.body })
      .from(s.notes)
      .where(and(eq(s.notes.userId, user.id), or(ilike(s.notes.title, like), ilike(s.notes.body, like))))
      .orderBy(desc(s.notes.updatedAt))
      .limit(5),
  ]);
  return [
    ...goals.map((g) => ({
      id: g.id,
      title: g.title,
      href: `/goals/${g.id}`,
      type: "Goal" as const,
    })),
    ...tasks.map((t) => ({
      id: t.id,
      title: t.title,
      href: `/tasks/${t.id}`,
      type: "Task" as const,
    })),
    ...notes.map((n) => ({
      id: n.id,
      title: n.title || n.body.slice(0, 60) || "Untitled note",
      href: `/notes/${n.id}`,
      type: "Note" as const,
    })),
  ];
}

const AskInput = z.object({
  conversationId: z.string().uuid().nullable(),
  text: z.string().trim().min(1, "Type a message").max(4000, "That message is too long"),
});

/** One turn of the Ask panel. Same assistant and limits as the Chat page; replies are saved there too. */
export async function askAction(conversationId: string | null, text: string): Promise<ActionResult<{ conversationId: string; reply: AskMessage }>> {
  const { user, prefs } = await requireAuth();
  const parsed = AskInput.safeParse({ conversationId, text });
  if (!parsed.success)
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid message.",
    };
  const [max, key] = features().ai ? [40, `ai:chat:${user.id}`] : [200, `chat:${user.id}`];
  if (!(await rateLimit(key, max, 3600)))
    return {
      ok: false,
      error: "You've sent a lot of messages this hour. Please try again later.",
    };
  try {
    const res = await sendChatMessage(user, prefs, parsed.data.conversationId, parsed.data.text);
    revalidatePath("/chat");
    revalidatePath("/suggestions");
    const r = res.reply;
    return {
      ok: true,
      data: {
        conversationId: res.conversationId,
        reply: {
          id: r.id,
          role: "assistant",
          content: r.content,
          suggestions: r.suggestionIds.length,
        },
      },
    };
  } catch (err) {
    if (err instanceof ChatError) return { ok: false, error: err.message };
    console.error("[ask] turn failed", err);
    return {
      ok: false,
      error: "The assistant could not answer just now. Please try again.",
    };
  }
}
