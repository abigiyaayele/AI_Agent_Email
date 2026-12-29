import { AlertTriangle, ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui";
import { formatMinutes } from "@/lib/domain/timer";
import type { AiSuggestion } from "@/server/db/schema";
import { formatMoney } from "@/lib/domain/money";
import { habitCheckinPayload, lifestylePayload, schedulePayload, tasksPayload } from "@/server/services/suggestions";
import { SuggestionActions } from "./suggestion-actions";

/**
 * A pending proposal (new tasks, a day plan, a reschedule, a habit check-in or a Lifestyle change) with Accept and
 * Dismiss. Shown in the chat and on the Suggestions page. Goal plans have their own review page.
 */
export function SuggestionCard({ row, stay = false }: { row: AiSuggestion; stay?: boolean }) {
  let body: ReactNode;
  let warnings: string[] = [];
  try {
    if (row.kind === "tasks") {
      const p = tasksPayload(row);
      warnings = p.warnings;
      body = (
        <ul className="mt-2 space-y-1 text-sm">
          {p.tasks.map((t, i) => (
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
      );
    } else if (row.kind === "day_plan" || row.kind === "reschedule") {
      const p = schedulePayload(row);
      warnings = p.warnings;
      const sorted = [...p.moves].sort((a, b) => `${a.toDate} ${a.toTime}`.localeCompare(`${b.toDate} ${b.toTime}`));
      body = (
        <div className="mt-2 space-y-2 text-sm">
          {p.priorities.length ? (
            <p>
              <span className="font-medium">Top priorities:</span> {p.priorities.join(", ")}
            </p>
          ) : null}
          <ul className="space-y-1">
            {sorted.map((m) => (
              <li key={m.taskId} className="flex flex-wrap items-center gap-x-2">
                <span className="tabular-nums text-muted">{p.date === m.toDate ? m.toTime : `${m.toDate} ${m.toTime}`}</span>
                <span>{m.title}</span>
                {m.fromLabel ? (
                  <span className="flex items-center gap-1 text-xs text-muted">
                    was {m.fromLabel} <ArrowRight size={11} aria-hidden />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {p.notes.length ? (
            <ul className="space-y-0.5 text-xs text-muted">
              {p.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          ) : null}
        </div>
      );
    } else if (row.kind === "habit_checkin") {
      const p = habitCheckinPayload(row);
      body = (
        <p className="mt-2 text-sm">
          {p.valueLabel ? (
            <>
              Log <span className="font-medium">{p.valueLabel}</span> for <span className="font-medium">{p.habitTitle}</span> on {p.date}
              {p.previousLabel ? ` (now ${p.previousLabel})` : ""}.
            </>
          ) : p.quit ? (
            <>
              {p.done ? "Clear the slip logged for" : "Log a slip for"} <span className="font-medium">{p.habitTitle}</span> on {p.date}.
            </>
          ) : (
            <>
              {p.done ? "Mark" : "Unmark"} <span className="font-medium">{p.habitTitle}</span> as done on {p.date}.
            </>
          )}
        </p>
      );
    } else if (row.kind === "lifestyle") {
      const p = lifestylePayload(row);
      const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
      body =
        p.action === "money" ? (
          <p className="mt-2 text-sm">
            Record {p.kind === "income" ? "income of" : "an expense of"} <span className="font-medium">{formatMoney(p.amount, p.currency)}</span>
            {p.title ? <> for “{p.title}”</> : null}
            {p.categoryName ? <> under {p.categoryName}</> : null} on {p.date}.
          </p>
        ) : p.action === "chore" ? (
          <p className="mt-2 text-sm">
            Add the chore <span className="font-medium">{p.title}</span>,{" "}
            {p.repeat === "none" ? `on ${p.startDate}` : p.repeat === "day" ? "every day" : p.repeat === "week" ? `every week${p.weekdays.length ? ` on ${p.weekdays.map((d) => DAYS[d - 1]).join(", ")}` : ""}` : "every month"}
            {p.dueTime ? ` by ${p.dueTime}` : ""}
            {p.assigneeName ? `, for ${p.assigneeName}` : ""}.
          </p>
        ) : p.action === "budget" ? (
          <div className="mt-2 text-sm">
            <p>
              Set a monthly income of <span className="font-medium">{formatMoney(p.monthlyIncome, p.currency)}</span> with the {p.method.replace(/_/g, "/")} method, and set this month&apos;s category limits from it:
            </p>
            <p className="text-muted">
              Needs {formatMoney(p.split.needs, p.currency)} · Wants {formatMoney(p.split.wants, p.currency)} · Savings {formatMoney(p.split.savings, p.currency)}
            </p>
          </div>
        ) : p.action === "savings" ? (
          <p className="mt-2 text-sm">
            Start a savings goal <span className="font-medium">{p.emoji} {p.name}</span> for {formatMoney(p.targetAmount, p.currency)}
            {p.targetDate ? ` by ${p.targetDate}` : ""}
            {p.monthlyContribution ? `, putting aside ${formatMoney(p.monthlyContribution, p.currency)} a month` : ""}.
          </p>
        ) : p.action === "chores" ? (
          <div className="mt-2 text-sm">
            <p>
              Add <span className="font-medium">{p.name}</span> from {p.startDate}:
            </p>
            <ul className="mt-1 space-y-0.5 text-muted">
              {p.chores.map((c, i) => (
                <li key={i}>
                  {c.title}: {c.repeat === "day" ? (c.every === 1 ? "every day" : `every ${c.every} days`) : c.repeat === "week" ? `${c.every === 1 ? "every week" : `every ${c.every} weeks`}${c.weekdays.length ? ` on ${c.weekdays.map((d) => DAYS[d - 1]).join(", ")}` : ""}` : c.every === 1 ? "every month" : `every ${c.every} months`}
                  {c.assigneeName ? ` · ${c.assigneeName}` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : p.action === "trip" ? (
          <div className="mt-2 text-sm">
            <p>
              Plan <span className="font-medium">{p.emoji} {p.title}</span>, {p.startDate} to {p.endDate}
              {p.budget ? `, budget ${formatMoney(p.budget, p.currency)}` : ""}
              {p.packing ? ", with a starter packing list" : ""}.
            </p>
            {p.plans.length ? (
              <ul className="mt-1 space-y-0.5 text-muted">
                {p.plans.map((x, i) => (
                  <li key={i}>
                    {x.date}
                    {x.time ? ` ${x.time}` : ""}: {x.title}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <div className="mt-2 text-sm">
            <p>
              Add to <span className="font-medium">{p.listName}</span>
              {p.listId ? "" : " (a new list)"}:
            </p>
            <p className="text-muted">{p.items.map((i) => (i.unit ? `${i.quantity} ${i.unit} ${i.name}` : i.quantity !== 1 ? `${i.quantity} × ${i.name}` : i.name)).join(", ")}</p>
          </div>
        );
    } else {
      return null;
    }
  } catch {
    return <p className="text-sm text-muted">This suggestion can no longer be applied.</p>;
  }
  return (
    <div className="rounded-lg border border-border bg-surface p-3 text-fg" data-testid="suggestion-card" data-kind={row.kind}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{row.title}</p>
        {row.status === "pending" ? (
          <Badge tone="warn">Waiting for you</Badge>
        ) : (
          <Badge tone={row.status === "accepted" ? "ok" : "neutral"}>{row.status === "accepted" ? "Accepted" : "Dismissed"}</Badge>
        )}
      </div>
      {body}
      {warnings.length ? (
        <ul className="mt-2 space-y-1 text-xs text-warn">
          {warnings.map((w, i) => (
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
