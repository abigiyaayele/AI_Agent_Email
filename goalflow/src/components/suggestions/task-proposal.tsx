import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui";
import { formatMinutes } from "@/lib/domain/timer";
import type { AiSuggestion } from "@/server/db/schema";
import { tasksPayload } from "@/server/services/suggestions";
import { SuggestionActions } from "./suggestion-actions";

/** A proposed batch of tasks with Accept / Dismiss. Shown in the chat and on the Suggestions page. */
export function TaskProposal({ row, stay = false }: { row: AiSuggestion; stay?: boolean }) {
  let payload;
  try {
    payload = tasksPayload(row);
  } catch {
    return <p className="text-sm text-muted">This suggestion can no longer be applied.</p>;
  }
  return (
    <div className="rounded-lg border border-border p-3" data-testid="task-proposal">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{row.title}</p>
        {row.status === "pending" ? (
          <Badge tone="warn">Waiting for you</Badge>
        ) : (
          <Badge tone={row.status === "accepted" ? "ok" : "neutral"}>{row.status === "accepted" ? "Accepted" : "Dismissed"}</Badge>
        )}
      </div>
      <ul className="mt-2 space-y-1 text-sm">
        {payload.tasks.map((t, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-2">
            <span>{t.title}</span>
            <span className="text-xs text-muted">
              {[t.date ? `${t.date}${t.time ? ` ${t.time}` : ""}` : "No date", t.estimatedMinutes ? formatMinutes(t.estimatedMinutes) : null, t.priority !== "medium" ? `${t.priority[0]!.toUpperCase()}${t.priority.slice(1)} priority` : null]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </li>
        ))}
      </ul>
      {payload.warnings.length ? (
        <ul className="mt-2 space-y-1 text-xs text-warn">
          {payload.warnings.map((w, i) => (
            <li key={i} className="flex items-start gap-1">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" aria-hidden /> {w}
            </li>
          ))}
        </ul>
      ) : null}
      {row.status === "pending" ? (
        <div className="mt-3">
          <SuggestionActions id={row.id} label={row.title} stay={stay} />
        </div>
      ) : null}
    </div>
  );
}
