"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Button, Textarea } from "@/components/ui";
import { ConfirmButton } from "@/components/ui/dialog";
import { deleteConversationAction, sendChatAction } from "@/server/actions/assistant";

/** Message box for the chat. Enter sends, Shift+Enter adds a line. */
export function ChatComposer({
  conversationId,
  examples = [],
  actions = [],
}: {
  conversationId: string | null;
  examples?: string[];
  /** One-click requests such as "Plan my day"; they send right away. */
  actions?: { label: string; text: string }[];
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLTextAreaElement>(null);

  const send = (value: string) => {
    const msg = value.trim();
    if (!msg || pending) return;
    setError(null);
    setPendingText(msg);
    start(async () => {
      const res = await sendChatAction(conversationId, msg);
      setPendingText(null);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setText("");
      if (res.data!.conversationId !== conversationId) router.push(`/chat?c=${res.data!.conversationId}`);
      else router.refresh();
    });
  };

  return (
    <div className="space-y-2">
      {examples.length ? (
        <div>
          <p className="mb-2 text-sm text-muted">Try one of these:</p>
          <ul className="flex flex-wrap gap-2">
            {examples.map((e) => (
              <li key={e}>
                <button
                  type="button"
                  className="rounded-full border border-border px-3 py-1 text-left text-xs hover:bg-surface-2"
                  onClick={() => {
                    setText(e);
                    ref.current?.focus();
                  }}
                >
                  {e}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {pendingText ? (
        <div className="flex justify-end" aria-live="polite">
          <div className="max-w-[85%] rounded-xl bg-accent/70 px-3 py-2 text-sm text-white">
            <p className="whitespace-pre-wrap">{pendingText}</p>
            <p className="mt-1 text-xs opacity-80">Thinking…</p>
          </div>
        </div>
      ) : null}
      {actions.length ? (
        <div className="flex flex-wrap gap-2" aria-label="Quick requests">
          {actions.map((a) => (
            <Button key={a.label} size="sm" disabled={pending} title={a.text} onClick={() => send(a.text)}>
              {a.label}
            </Button>
          ))}
        </div>
      ) : null}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(text);
        }}
        className="flex items-end gap-2"
      >
        <label htmlFor="chat-input" className="sr-only">
          Message
        </label>
        <Textarea
          id="chat-input"
          ref={ref}
          rows={2}
          maxLength={4000}
          value={text}
          disabled={pending}
          placeholder="Ask about your day, money, home or trips, or describe what to add…"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(text);
            }
          }}
          className="flex-1"
        />
        <Button type="submit" variant="primary" disabled={pending || !text.trim()}>
          {pending ? "Sending…" : "Send"}
        </Button>
      </form>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function DeleteConversationButton({ id }: { id: string }) {
  const router = useRouter();
  return (
    <ConfirmButton
      title="Delete this chat?"
      description="The messages are deleted. Suggestions it made stay on the Suggestions page."
      onConfirm={async () => {
        const res = await deleteConversationAction(id);
        if (res.ok) router.push("/chat");
      }}
    >
      Delete chat
    </ConfirmButton>
  );
}
