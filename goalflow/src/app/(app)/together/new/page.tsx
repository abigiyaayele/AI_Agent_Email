import { CreateWizard } from "@/components/together/create-wizard";
import { PageHeader } from "@/components/ui";
import { GOAL_CATEGORIES, GOAL_KINDS, type GoalKind } from "@/lib/constants";
import { todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";

export const metadata = { title: "New goal" };

export default async function NewTogetherGoalPage({ searchParams }: { searchParams: Promise<{ kind?: string; title?: string; template?: string }> }) {
  const { prefs } = await requireAuth();
  const sp = await searchParams;
  const kind = (GOAL_KINDS as readonly string[]).includes(sp.kind ?? "") ? (sp.kind as GoalKind) : undefined;
  return (
    <div>
      <PageHeader title="New goal" subtitle="Four short steps: what you want, how you'll measure it, when, and who's in." />
      <CreateWizard today={todayIn(prefs.timezone)} categories={GOAL_CATEGORIES} initial={{ kind, title: sp.title?.slice(0, 200), template: sp.template }} />
    </div>
  );
}
