import { PageHeader } from "@/components/ui";
import { features } from "@/lib/env";
import { periodContaining, todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { getSuggestion, goalPlanPayload } from "@/server/services/suggestions";
import { PlanWizard, type ResumePlan } from "./wizard";

export const metadata = { title: "Plan a yearly goal" };

export default async function PlanPage({ searchParams }: { searchParams: Promise<{ suggestion?: string }> }) {
  const { user, prefs } = await requireAuth();
  const { suggestion } = await searchParams;
  const today = todayIn(prefs.timezone);
  const yearEnd = periodContaining("year", today, prefs.timezone).end;
  let resume: ResumePlan | undefined;
  if (suggestion && /^[0-9a-f-]{36}$/i.test(suggestion)) {
    const row = await getSuggestion(user.id, suggestion);
    if (row && row.status === "pending" && row.kind === "goal_plan") {
      try {
        const p = goalPlanPayload(row);
        resume = { suggestionId: row.id, title: row.title, source: row.source, plan: p.plan, workload: p.workload, notes: p.notes, summary: p.summary, warnings: p.warnings };
      } catch {
        resume = undefined;
      }
    }
  }
  return (
    <div className="space-y-5">
      <PageHeader
        title="Plan a yearly goal"
        subtitle="Define the outcome, make it measurable, add any details you know, then review a proposed yearly, quarterly, monthly, weekly and daily breakdown before anything is saved."
      />
      <PlanWizard key={resume?.suggestionId ?? "new"} today={today} yearEnd={yearEnd} aiEnabled={features().ai} resume={resume} workingDays={prefs.workingDays} />
    </div>
  );
}
