import Link from "next/link";
import { Card, EmptyState, cn } from "@/components/ui";
import { DeleteDestinationButton, DestinationButton, DestinationStatusSelect, SaveForButton, TripButton } from "@/components/travel/travel-client";
import { DestinationCard, TravelHeader } from "@/components/travel/travel-bits";
import { DESTINATION_STATUSES, DESTINATION_STATUS_LABEL } from "@/lib/constants";
import { todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { moneySetup } from "@/server/services/money";
import { travelOverview } from "@/server/services/travel";

export const metadata = { title: "Destinations · Travel" };

export default async function DestinationsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const { user, prefs } = await requireAuth();
  const today = todayIn(prefs.timezone);
  const [o, settings] = await Promise.all([travelOverview(user.id, today), moneySetup(user.id)]);
  const canShare = Boolean(o.ctx.householdId);
  const status = DESTINATION_STATUSES.find((x) => x === sp.status);
  const shown = o.destinations.filter((d) => !status || d.dest.status === status);
  const chip = (active: boolean) => cn("rounded-full border px-3 py-1 text-sm transition-colors", active ? "border-transparent bg-accent text-accent-fg" : "border-border hover:bg-surface-2");

  return (
    <div className="space-y-5">
      <TravelHeader title="Destinations" subtitle="Places you dream of, are planning, have booked or have been." actions={<DestinationButton currency={settings.currency} canShare={canShare} />} />
      <nav aria-label="Filter destinations" className="flex flex-wrap gap-1.5">
        <Link href="/lifestyle/travel/destinations" className={chip(!status)}>
          All · {o.destinations.length}
        </Link>
        {DESTINATION_STATUSES.map((st) => (
          <Link key={st} href={`/lifestyle/travel/destinations?status=${st}`} className={chip(status === st)}>
            {DESTINATION_STATUS_LABEL[st].label} · {o.destinations.filter((d) => d.dest.status === st).length}
          </Link>
        ))}
      </nav>
      {shown.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map(({ dest: d, savings }) => {
            const mine = d.userId === user.id;
            return (
              <DestinationCard
                key={d.id}
                d={d}
                savings={savings}
                shared={Boolean(d.householdId)}
                actions={
                  <>
                    <DestinationStatusSelect id={d.id} name={d.name} value={d.status} />
                    {d.status !== "visited" ? <TripButton v={{ title: `Trip to ${d.name}`, emoji: d.emoji, destinationId: d.id, currency: d.currency, budget: d.estimatedCost }} destinations={[{ id: d.id, name: d.name, emoji: d.emoji }]} canShare={canShare} today={today} currency={d.currency} label="Plan" variant="ghost" /> : null}
                    {!savings && d.status !== "visited" ? <SaveForButton kind="destination" id={d.id} name={d.name} currency={d.currency} amount={d.estimatedCost} /> : null}
                    <span className="ml-auto flex">
                      <DestinationButton
                        currency={settings.currency}
                        canShare={canShare}
                        v={{ id: d.id, name: d.name, country: d.country, emoji: d.emoji, imageUrl: d.imageUrl, status: d.status, bestTime: d.bestTime, estimatedCost: d.estimatedCost, currency: d.currency, notes: d.notes, visitedOn: d.visitedOn, shared: Boolean(d.householdId), owner: mine }}
                      />
                      {mine ? <DeleteDestinationButton id={d.id} name={d.name} /> : null}
                    </span>
                  </>
                }
              />
            );
          })}
        </div>
      ) : (
        <Card>
          <EmptyState title={status ? `Nothing marked ${DESTINATION_STATUS_LABEL[status].label.toLowerCase()}` : "No destinations yet"} action={!status ? <DestinationButton currency={settings.currency} canShare={canShare} label="Add a dream destination" /> : undefined}>
            {status ? "Change a destination's status on its card." : "Add places you want to visit, with a photo, the best time to go and a rough cost."}
          </EmptyState>
        </Card>
      )}
    </div>
  );
}
