import Link from "next/link";
import { CalendarDays, Globe2, MapPin, Plane, Sparkles } from "lucide-react";
import { Card, CardHeader, EmptyState, LinkButton, Stat, cn } from "@/components/ui";
import { DestinationButton, SaveForButton, TripButton } from "@/components/travel/travel-client";
import { DestinationCard, TravelHeader, TripCard, tripDates } from "@/components/travel/travel-bits";
import { daysUntil, formatMoney } from "@/lib/domain/money";
import { todayIn } from "@/lib/domain/periods";
import { tripLength } from "@/lib/domain/travel";
import { requireAuth } from "@/server/auth/session";
import { moneySetup } from "@/server/services/money";
import { travelOverview } from "@/server/services/travel";

export const metadata = { title: "Travel" };

export default async function TravelPage() {
  const { user, prefs } = await requireAuth();
  const today = todayIn(prefs.timezone);
  const [o, settings] = await Promise.all([travelOverview(user.id, today), moneySetup(user.id)]);
  const canShare = Boolean(o.ctx.householdId);
  const destOpts = o.destinations.filter((d) => d.dest.status !== "visited").map((d) => ({ id: d.dest.id, name: d.dest.name, emoji: d.dest.emoji }));
  const n = o.next;
  const dreams = o.destinations.filter((d) => d.dest.status !== "visited").slice(0, 6);

  return (
    <div className="space-y-5">
      <TravelHeader
        title="Travel"
        subtitle="Dream destinations, trips you're planning, and the money to get there."
        actions={
          <>
            <DestinationButton currency={settings.currency} canShare={canShare} label="Dream destination" />
            <TripButton destinations={destOpts} canShare={canShare} today={today} currency={settings.currency} variant="secondary" />
          </>
        }
      />

      {n ? (
        <section className="hero-wash relative overflow-hidden rounded-2xl border border-border p-5 sm:p-6">
          <div className="flex flex-wrap items-start gap-5">
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-sm font-medium text-muted">{n.phase === "ongoing" ? "On your trip now" : "Next trip"}</p>
              <h2 className="mt-1 text-2xl font-semibold">
                <span aria-hidden>{n.trip.emoji}</span> {n.trip.title}
              </h2>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg/80">
                <span className="inline-flex items-center gap-1">
                  <CalendarDays size={14} aria-hidden /> {tripDates(n.trip)}
                </span>
                {n.destination ? (
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={14} aria-hidden /> {n.destination.name}
                    {n.destination.country ? `, ${n.destination.country}` : ""}
                  </span>
                ) : null}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <LinkButton variant="primary" href={`/lifestyle/travel/trips/${n.trip.id}`}>
                  Open trip plan
                </LinkButton>
                {!n.savings && n.phase === "upcoming" && (n.trip.budget ?? 0) > 0 ? <SaveForButton kind="trip" id={n.trip.id} name={n.trip.title} currency={n.trip.currency} amount={n.trip.budget} byDate={n.trip.startDate} size="md" /> : null}
              </div>
            </div>
            <div className="grid flex-1 basis-72 grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-surface/85 p-3 shadow-sm">
                <p className="text-2xl font-bold tabular-nums">{n.phase === "ongoing" ? `Day ${daysUntil(today, n.trip.startDate) + 1}` : daysUntil(n.trip.startDate, today)}</p>
                <p className="text-xs text-muted">{n.phase === "ongoing" ? `of ${tripLength(n.trip).days}` : daysUntil(n.trip.startDate, today) === 1 ? "day to go" : "days to go"}</p>
              </div>
              <div className="rounded-xl bg-surface/85 p-3 shadow-sm">
                <p className="text-2xl font-bold tabular-nums">{n.ready.pct}%</p>
                <p className="text-xs text-muted">ready</p>
              </div>
              <div className="rounded-xl bg-surface/85 p-3 shadow-sm">
                <p className={cn("text-2xl font-bold tabular-nums", n.money.state === "over" && "text-danger")}>{n.money.budget ? `${n.money.pct}%` : formatMoney(n.money.spent, n.trip.currency, { compact: true })}</p>
                <p className="text-xs text-muted">{n.money.budget ? "of budget spent" : "spent"}</p>
              </div>
              {n.savings ? (
                <div className="col-span-3 rounded-xl bg-surface/85 p-3 text-left shadow-sm">
                  <p className="flex justify-between text-xs">
                    <span className="font-medium">Saving for it</span>
                    <span className="tabular-nums text-muted">
                      {formatMoney(n.savings.savedAmount, n.savings.currency, { compact: true })} / {formatMoney(n.savings.targetAmount, n.savings.currency, { compact: true })}
                    </span>
                  </p>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div className="pop-green goal-fill h-full rounded-full" style={{ width: `${Math.min(100, (n.savings.savedAmount / n.savings.targetAmount) * 100)}%` }} />
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat tone="violet" icon={<Sparkles size={18} />} label="Dream destinations" value={o.counts.dreams} />
        <Stat tone="indigo" icon={<Plane size={18} />} label="Trips" value={o.counts.trips} hint={`${o.upcoming.length} coming up`} />
        <Stat tone="green" icon={<MapPin size={18} />} label="Places visited" value={o.counts.visited} />
        <Stat tone="sky" icon={<Globe2 size={18} />} label="Countries" value={o.counts.countries} hint="from places visited" />
      </div>

      <Card>
        <CardHeader title="Where you want to go" subtitle="Your travel bucket list." action={o.destinations.length ? <LinkButton size="sm" variant="ghost" href="/lifestyle/travel/destinations">All destinations</LinkButton> : undefined} />
        {dreams.length ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {dreams.map(({ dest, savings }) => (
              <DestinationCard key={dest.id} d={dest} savings={savings} shared={Boolean(dest.householdId)} />
            ))}
          </div>
        ) : (
          <EmptyState title="Start your travel bucket list" action={<DestinationButton currency={settings.currency} canShare={canShare} label="Add a dream destination" />}>
            Add places you dream of, from Lalibela and the Simien Mountains to Zanzibar or Tokyo, with a photo, the best time to go and a rough cost. Then save for them and plan the trip.
          </EmptyState>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Coming up" action={<LinkButton size="sm" variant="ghost" href="/lifestyle/travel/trips">All trips</LinkButton>} />
          {o.upcoming.length ? (
            <div className="grid gap-3">
              {o.upcoming.slice(0, 3).map((t) => (
                <TripCard key={t.trip.id} t={t} today={today} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">No trips planned yet. Plan one with dates, a budget, a day-by-day plan, a packing list and your documents.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Memories" subtitle="Trips you've taken." />
          {o.past.length ? (
            <ul className="divide-y divide-border">
              {o.past.slice(0, 6).map(({ trip, money }) => (
                <li key={trip.id} className="flex items-center gap-3 py-2.5 text-sm">
                  <span className="text-xl" aria-hidden>
                    {trip.emoji}
                  </span>
                  <Link href={`/lifestyle/travel/trips/${trip.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                    {trip.title}
                  </Link>
                  <span className="text-xs text-muted">{tripDates(trip)}</span>
                  <span className="tabular-nums">{formatMoney(money.spent, trip.currency, { compact: true })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Finished trips show here, with what they cost.</p>
          )}
        </Card>
      </div>
    </div>
  );
}
