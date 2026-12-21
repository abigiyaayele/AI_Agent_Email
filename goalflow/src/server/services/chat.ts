import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";

/** Saved assistant conversations. Each person sees only their own. */
export class ChatError extends Error {}

export function listConversations(userId: string, limit = 30) {
  return db()
    .select({ id: s.aiConversations.id, title: s.aiConversations.title, updatedAt: s.aiConversations.updatedAt })
    .from(s.aiConversations)
    .where(eq(s.aiConversations.userId, userId))
    .orderBy(desc(s.aiConversations.updatedAt))
    .limit(limit);
}

export async function getConversation(userId: string, id: string) {
  const [conv] = await db()
    .select()
    .from(s.aiConversations)
    .where(and(eq(s.aiConversations.id, id), eq(s.aiConversations.userId, userId)));
  if (!conv) return null;
  const messages = await db()
    .select()
    .from(s.aiMessages)
    .where(and(eq(s.aiMessages.conversationId, id), eq(s.aiMessages.userId, userId)))
    .orderBy(asc(s.aiMessages.createdAt));
  return { ...conv, messages };
}

export async function createConversation(userId: string, firstMessage: string) {
  const title = firstMessage.replace(/\s+/g, " ").trim().slice(0, 80) || "New chat";
  const [row] = await db().insert(s.aiConversations).values({ userId, title }).returning();
  return row!;
}

export async function deleteConversation(userId: string, id: string) {
  const rows = await db()
    .delete(s.aiConversations)
    .where(and(eq(s.aiConversations.id, id), eq(s.aiConversations.userId, userId)))
    .returning({ id: s.aiConversations.id });
  if (!rows.length) throw new ChatError("Conversation not found.");
}

export async function appendMessage(
  userId: string,
  conversationId: string,
  m: Pick<s.AiMessage, "role" | "content"> & Partial<Pick<s.AiMessage, "toolCalls" | "suggestionIds" | "source" | "inputTokens" | "outputTokens">>,
) {
  const [row] = await db()
    .insert(s.aiMessages)
    .values({ userId, conversationId, ...m, content: m.content.slice(0, 20000) })
    .returning();
  await db().update(s.aiConversations).set({ updatedAt: new Date() }).where(eq(s.aiConversations.id, conversationId));
  return row!;
}
