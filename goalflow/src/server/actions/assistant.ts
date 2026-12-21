"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { features } from "@/lib/env";
import type { ActionResult } from "@/lib/validation/common";
import { rateLimit } from "@/server/auth/rate-limit";
import { requireAuth } from "@/server/auth/session";
import { aiAdvice, type AiAdvice } from "@/server/services/assistant";
import { sendChatMessage } from "@/server/services/assistant-chat";
import { ChatError, deleteConversation } from "@/server/services/chat";

export async function aiAdviceAction(): Promise<AiAdvice | { error: string }> {
  const { user, prefs } = await requireAuth();
  if (!(await rateLimit(`ai:${user.id}`, 30, 3600))) return { error: "You've asked the AI a lot this hour. Please try again later." };
  return aiAdvice(user.id, prefs);
}

const ChatInput = z.object({
  conversationId: z.string().uuid().nullable(),
  text: z.string().trim().min(1, "Type a message").max(4000, "That message is too long"),
});

/** Send one chat message. The reply is produced through GoalFlow's MCP tools; nothing is changed without approval. */
export async function sendChatAction(conversationId: string | null, text: string): Promise<ActionResult<{ conversationId: string }>> {
  const { user, prefs } = await requireAuth();
  const parsed = ChatInput.safeParse({ conversationId, text });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid message." };
  const [max, key] = features().ai ? [40, `ai:chat:${user.id}`] : [200, `chat:${user.id}`];
  if (!(await rateLimit(key, max, 3600))) return { ok: false, error: "You've sent a lot of messages this hour. Please try again later." };
  try {
    const res = await sendChatMessage(user, prefs, parsed.data.conversationId, parsed.data.text);
    revalidatePath("/chat");
    revalidatePath("/suggestions");
    return { ok: true, data: { conversationId: res.conversationId } };
  } catch (err) {
    if (err instanceof ChatError) return { ok: false, error: err.message };
    console.error("[chat] turn failed", err);
    return { ok: false, error: "The assistant could not answer just now. Please try again." };
  }
}

export async function deleteConversationAction(id: string): Promise<ActionResult> {
  const { user } = await requireAuth();
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: "Unknown conversation." };
  try {
    await deleteConversation(user.id, id);
  } catch (err) {
    if (err instanceof ChatError) return { ok: false, error: err.message };
    throw err;
  }
  revalidatePath("/chat");
  return { ok: true };
}
