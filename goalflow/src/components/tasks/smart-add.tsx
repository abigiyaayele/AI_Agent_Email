"use client";

import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Button, Input } from "@/components/ui";
import { parseTaskText } from "@/lib/domain/nl-task";
import { formatMinutes } from "@/lib/domain/timer";
import { addParsedTasksAction } from "@/server/actions/tasks";

/**
 * Plain-language task entry: "Tomorrow study NestJS for 2 hours, read 20 pages and gym at 6 PM".
 * Shows what it understood before anything is added; the person adds them with one click.
 */
export function SmartAdd({ today }: { today: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const parsed = useMemo(() => (text.trim() ? parseTaskText(text, today) : []), [text, today]);

  const add = () =>
    start(async () => {
      setError(null);
      setMessage(null);
      const res = await addParsedTasksAction(
        parsed.map((t) => ({ title: t.title, date: t.date ?? "", time: t.time ?? "", estimatedMinutes: t.estimatedMinutes ?? "", goalId: "", priority: t.priority })),
      );
      if (!res.ok) return setError(res.conflicts?.length ? `${res.error} (${res.conflicts.map((c) => `${c.label} ${c.start}–${c.end}`).join(", ")})` : res.error);
      setText("");
      setMessage(res.message ?? "Added.");
      router.refresh();
    });

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Sparkles size={16} className="shrink-0 text-accent" aria-hidden />
        <Input
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setMessage(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && parsed.length && !pending) {
              e.preventDefault();
              add();
            }
          }}
          maxLength={2000}
          placeholder="Or type in plain words: “Tomorrow study for 2 hours, read 20 pages and gym at 6 PM”"
          aria-label="Add tasks in plain words"
        />
      </div>
      {parsed.length ? (
        <div className="rounded-lg border border-border p-2 text-sm" aria-live="polite">
          <p className="mb-1 text-xs text-muted">I’ll add:</p>
          <ul className="space-y-0.5">
            {parsed.map((t, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-2">
                <span>{t.title}</span>
                <span className="text-xs text-muted">
                  {[t.date ? `${t.date === today ? "today" : t.date}${t.time ? ` ${t.time}` : ""}` : "no date", t.estimatedMinutes ? formatMinutes(t.estimatedMinutes) : null, t.priority !== "medium" ? `${t.priority} priority` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ul>
          <Button size="sm" variant="primary" className="mt-2" disabled={pending} onClick={add}>
            {pending ? "Adding…" : `Add ${parsed.length} task${parsed.length === 1 ? "" : "s"}`}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {message ? <p className="text-sm text-ok">{message}</p> : null}
    </div>
  );
}
