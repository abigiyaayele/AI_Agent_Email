import Link from "next/link";
import {
  Badge,
  Card,
  CardHeader,
  EmptyState,
  LinkButton,
  PageHeader,
} from "@/components/ui";
import { SuggestionActions } from "@/components/suggestions/suggestion-actions";
import { SuggestionCard } from "@/components/suggestions/suggestion-card";
import { SUGGESTION_KIND_LABEL } from "@/lib/constants";
import { formatInstant } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import type { AiSuggestion } from "@/server/db/schema";
import {
  goalPlanPayload,
  listSuggestions,
} from "@/server/services/suggestions";

export const metadata = { title: "Suggestions" };

function summary(row: AiSuggestion) {
  if (row.kind !== "goal_plan") return null;
  try {
    const { plan } = goalPlanPayload(row);
    const goals = plan.goals.filter((g) => g.include).length;
    const tasks = plan.tasks.filter((t) => t.include).length;
    return `${goals} goal${goals === 1 ? "" : "s"}, ${plan.milestones.length} milestone${plan.milestones.length === 1 ? "" : "s"}, ${tasks} task${tasks === 1 ? "" : "s"}`;
  } catch {
    return "This suggestion can no longer be applied.";
  }
}

export default async function SuggestionsPage() {
  const { user, prefs } = await requireAuth();
  const tz = prefs.timezone;
  const [pending, decided] = await Promise.all([
    listSuggestions(user.id, ["pending"]),
    listSuggestions(user.id, ["accepted", "dismissed"], 20),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Suggestions"
        subtitle="Plans proposed by the planner or the AI wait here. Nothing changes in your goals or tasks until you accept one."
        actions={
          <LinkButton href="/goals/plan" size="sm">
            Plan a new goal
          </LinkButton>
        }
      />
      <Card>
        <CardHeader title="Waiting for you" />
        {pending.length ? (
          <ul className="divide-y divide-border">
            {pending.map((row) =>
              row.kind !== "goal_plan" ? (
                <li key={row.id} className="py-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <Badge>{SUGGESTION_KIND_LABEL[row.kind]}</Badge>
                    <Badge tone={row.source === "ai" ? "accent" : "neutral"}>
                      {row.source === "ai"
                        ? "AI assistant"
                        : "Built-in assistant"}
                    </Badge>
                    <span className="text-xs text-muted">
                      proposed {formatInstant(row.createdAt, tz)}
                    </span>
                  </div>
                  <SuggestionCard row={row} stay />
                </li>
              ) : (
                <li
                  key={row.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{row.title}</p>
                      <Badge>{SUGGESTION_KIND_LABEL[row.kind]}</Badge>
                      <Badge tone={row.source === "ai" ? "accent" : "neutral"}>
                        {row.source === "ai"
                          ? "AI-assisted"
                          : "Built-in planner"}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-sm text-muted">
                      {summary(row)} · proposed{" "}
                      {formatInstant(row.createdAt, tz)}
                    </p>
                  </div>
                  <SuggestionActions
                    id={row.id}
                    label={row.title}
                    reviewHref={`/goals/plan?suggestion=${row.id}`}
                  />
                </li>
              ),
            )}
          </ul>
        ) : (
          <EmptyState title="No suggestions waiting">
            When you generate a goal plan or the assistant proposes tasks, a day plan or other changes, it is
            saved here until you accept or dismiss it.
          </EmptyState>
        )}
      </Card>
      {decided.length ? (
        <Card>
          <CardHeader title="Recently decided" />
          <ul className="divide-y divide-border">
            {decided.map((row) => {
              const rootId =
                typeof row.result?.rootId === "string"
                  ? row.result.rootId
                  : null;
              const href = rootId
                ? `/goals/${rootId}`
                : row.status !== "accepted"
                  ? null
                  : row.kind === "habit_checkin"
                    ? "/habits"
                    : row.kind === "lifestyle"
                      ? "/lifestyle"
                    : row.kind === "goal_plan"
                      ? null
                      : "/tasks";
              return (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
                >
                  <span className="min-w-0">
                    {href ? (
                      <Link href={href} className="hover:underline">
                        {row.title}
                      </Link>
                    ) : (
                      row.title
                    )}
                  </span>
                  <span className="flex items-center gap-2 text-muted">
                    <Badge tone={row.status === "accepted" ? "ok" : "neutral"}>
                      {row.status === "accepted" ? "Accepted" : "Dismissed"}
                    </Badge>
                    {formatInstant(row.decidedAt, tz)}
                  </span>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
