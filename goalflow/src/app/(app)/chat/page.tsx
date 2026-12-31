import Link from "next/link";
import { inArray, and, eq } from "drizzle-orm";
import { Badge, Card, PageHeader, cn } from "@/components/ui";
import { ChatComposer, DeleteConversationButton } from "@/components/assistant/chat-client";
import { SuggestionCard } from "@/components/suggestions/suggestion-card";
import { ASSISTANT_PROMPTS } from "@/lib/assistant-prompts";
import { aiOn } from "@/lib/env";
import { formatInstant } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { getConversation, listConversations } from "@/server/services/chat";

export const metadata = { title: "Chat" };

const ACTIONS = Object.values(ASSISTANT_PROMPTS).map((p) => ({ label: p.title, text: p.text }));

const EXAMPLES = [
  "What's on my plate today?",
  "I did my reading habit",
  "Tomorrow I need to study NestJS for two hours, read 20 pages, and go to the gym at 6 PM",
  "Which goals are behind?",
  "What should I do next?",
];

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const { user, prefs } = await requireAuth();
  const tz = prefs.timezone;
  const sp = await searchParams;
  const ai = aiOn(prefs);
  const switchedOff = !prefs.aiEnabled;
  const [conversations, conv] = await Promise.all([
    listConversations(user.id),
    sp.c && /^[0-9a-f-]{36}$/i.test(sp.c) ? getConversation(user.id, sp.c) : Promise.resolve(null),
  ]);
  const ids = conv?.messages.flatMap((m) => m.suggestionIds) ?? [];
  const suggestions = ids.length
    ? await db()
        .select()
        .from(s.aiSuggestions)
        .where(and(eq(s.aiSuggestions.userId, user.id), inArray(s.aiSuggestions.id, ids)))
    : [];
  const byId = new Map(suggestions.map((x) => [x.id, x]));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Chat"
        subtitle={
          ai
            ? "Ask about your day, goals and habits, or describe tasks in plain words. The assistant can only propose changes; you accept or dismiss them."
            : switchedOff
              ? "The AI is turned off in Settings, so GoalFlow's built-in assistant answers. It plans your day, coaches your week, turns plain sentences into tasks, and helps with money, chores, shopping and trips. Every change waits for you to accept it."
              : "GoalFlow's built-in assistant (no AI key is configured). It answers simple questions, plans your day, coaches your week, turns plain sentences into tasks, and helps with money, chores, shopping and trips. Every change waits for you to accept it."
        }
      />
      <div className="grid gap-5 lg:grid-cols-[16rem_1fr]">
        <Card className="h-fit">
          <Link href="/chat" className="mb-2 block rounded-md px-2 py-1.5 text-sm font-medium text-accent hover:bg-surface-2">
            + New chat
          </Link>
          {conversations.length ? (
            <ul className="space-y-0.5 text-sm">
              {conversations.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/chat?c=${c.id}`}
                    aria-current={conv?.id === c.id ? "page" : undefined}
                    className={cn("block truncate rounded-md px-2 py-1.5 hover:bg-surface-2", conv?.id === c.id && "bg-accent-soft text-accent")}
                  >
                    {c.title}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-2 text-sm text-muted">No saved chats yet.</p>
          )}
        </Card>

        <Card>
          {conv ? (
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="truncate font-medium">{conv.title}</h2>
              <DeleteConversationButton id={conv.id} />
            </div>
          ) : null}
          <ol className="space-y-4" aria-label="Messages">
            {conv?.messages.map((m) => (
              <li key={m.id} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cn("max-w-[85%] space-y-2 rounded-xl px-3 py-2 text-sm", m.role === "user" ? "bg-accent text-white" : "bg-surface-2")}>
                  <p className="whitespace-pre-wrap">{m.content}</p>
                  {m.suggestionIds.map((id) => {
                    const row = byId.get(id);
                    return row ? <SuggestionCard key={id} row={row} stay /> : null;
                  })}
                  {m.role === "assistant" ? (
                    <p className="flex flex-wrap items-center gap-1 text-xs text-muted">
                      <Badge tone={m.source === "ai" ? "accent" : "neutral"}>{m.source === "ai" ? "AI" : "Built-in"}</Badge>
                      {m.toolCalls.length ? <span>Used: {[...new Set(m.toolCalls)].join(", ").replaceAll("_", " ")}</span> : null}
                      <span>· {formatInstant(m.createdAt, tz, "HH:mm")}</span>
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-4">
            <ChatComposer conversationId={conv?.id ?? null} examples={conv ? [] : EXAMPLES} actions={ACTIONS} />
          </div>
        </Card>
      </div>
    </div>
  );
}
