import { Card, EmptyState } from "@/components/ui";
import { TripButton } from "@/components/travel/travel-client";
import { TravelHeader, TripCard } from "@/components/travel/travel-bits";
import { todayIn } from "@/lib/domain/periods";
import { requireAuth } from "@/server/auth/session";
import { moneySetup } from "@/server/services/money";
import { listDestinations, listTrips } from "@/server/services/travel";

export const metadata = { title: "Trips · Travel" };

export default async function TripsPage() {
  const { user, prefs } = await requireAuth();
  const today = todayIn(prefs.timezone);
  const [{ destinations }, all, settings] = await Promise.all([listDestinations(user.id), listTrips(user.id, today), moneySetup(user.id)]);
  const canShare = Boolean(all.ctx.householdId);
  const destOpts = destinations.filter((d) => d.status !== "visited").map((d) => ({ id: d.id, name: d.name, emoji: d.emoji }));
  const groups = [
    { title: "Now and coming up", rows: all.trips.filter((t) => t.phase === "ongoing" || t.phase === "upcoming") },
    { title: "Past trips", rows: all.trips.filter((t) => t.phase === "done").reverse() },
    { title: "Cancelled", rows: all.trips.filter((t) => t.phase === "cancelled") },
  ];

  return (
    <div className="space-y-5">
      <TravelHeader title="Trips" subtitle="Plans, packing, documents and spending for each trip." actions={<TripButton destinations={destOpts} canShare={canShare} today={today} currency={settings.currency} />} />
      {all.trips.length ? (
        groups.map((g) =>
          g.rows.length ? (
            <section key={g.title} aria-label={g.title} className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
                {g.title} · {g.rows.length}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {g.rows.map((t) => (
                  <TripCard key={t.trip.id} t={t} today={today} />
                ))}
              </div>
            </section>
          ) : null,
        )
      ) : (
        <Card>
          <EmptyState title="No trips yet" action={<TripButton destinations={destOpts} canShare={canShare} today={today} currency={settings.currency} label="Plan your first trip" />}>
            A trip gets a day-by-day plan, bookings, a packing list, travel documents with expiry checks, and a budget that your expenses count against.
          </EmptyState>
        </Card>
      )}
    </div>
  );
}
