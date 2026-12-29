import { Card, CardHeader, Badge } from "@/components/ui";
import { InviteBox, LeaveButton, PersonButton, PersonDot, RemovePersonButton } from "@/components/household/household-client";
import { HouseholdHeader, peopleOf } from "@/components/household/household-bits";
import { env } from "@/lib/env";
import { needHousehold } from "../_lib/need";

export const metadata = { title: "People · Household" };

export default async function HouseholdPeoplePage() {
  const { ctx } = await needHousehold();
  const people = peopleOf(ctx);
  const origin = env().APP_URL.replace(/\/$/, "");
  const accounts = people.filter((p) => p.hasAccount).length;

  return (
    <div className="space-y-5">
      <HouseholdHeader title="People" subtitle="Everyone who shares this home's chores, lists and budget." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title={`In ${ctx.household.name} · ${people.length}`} action={<PersonButton />} />
          <ul className="divide-y divide-border">
            {people.map((p) => (
              <li key={p.id} className="flex items-center gap-3 py-2.5">
                <PersonDot p={p} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {p.name}
                    {p.me ? <span className="text-muted"> (you)</span> : null}
                  </p>
                  <p className="text-xs text-muted">{p.hasAccount ? "Uses GoalFlow" : "No account · chores only"}</p>
                </div>
                {p.role === "owner" ? <Badge tone="accent">set it up</Badge> : null}
                <PersonButton p={p} />
                {!p.me && p.role !== "owner" && (!p.hasAccount || ctx.me.role === "owner") ? <RemovePersonButton p={p} /> : null}
              </li>
            ))}
          </ul>
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Invite your partner, family or roommates" subtitle="They sign in to GoalFlow and see the same household." />
            <InviteBox origin={origin} />
          </Card>
          <Card>
            <CardHeader title={accounts > 1 ? "Leave the household" : "Delete the household"} />
            <p className="mb-3 text-sm text-muted">
              {accounts > 1 ? "The household carries on for everyone else. Your personal money, goals and habits aren't touched." : "You're the only one with an account here, so leaving deletes the household and everything in it."}
            </p>
            <LeaveButton alone={accounts <= 1} />
          </Card>
        </div>
      </div>
    </div>
  );
}
