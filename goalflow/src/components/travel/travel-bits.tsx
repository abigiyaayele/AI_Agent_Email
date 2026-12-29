import type { ReactNode } from "react";
import Link from "next/link";
import { CalendarDays, Users } from "lucide-react";
import { cn } from "@/components/ui";
import { SectionHeader } from "@/components/lifestyle/section-header";
import { DESTINATION_STATUS_LABEL } from "@/lib/constants";
import { formatMoney } from "@/lib/domain/money";
import { formatDate } from "@/lib/domain/periods";
import { tripCountdown, tripLength, type tripMoney, type readiness } from "@/lib/domain/travel";
import type * as s from "@/server/db/schema";

export const TRAVEL_TABS = [
  { href: "/lifestyle/travel", label: "Overview" },
  { href: "/lifestyle/travel/destinations", label: "Destinations" },
  { href: "/lifestyle/travel/trips", label: "Trips" },
];

export function TravelHeader(props: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return <SectionHeader emoji="✈️" tone="indigo" tabs={TRAVEL_TABS} root="/lifestyle/travel" {...props} />;
}

export const tripDates = (t: { startDate: string; endDate: string }) =>
  t.startDate === t.endDate ? formatDate(t.startDate, "ccc d LLL yyyy") : `${formatDate(t.startDate, t.startDate.slice(0, 4) === t.endDate.slice(0, 4) ? "d LLL" : "d LLL yyyy")} – ${formatDate(t.endDate, "d LLL yyyy")}`;

/** A destination as a picture card: the photo (or a soft gradient with its icon), status and cost. */
export function DestinationCard({ d, savings, actions, shared }: { d: s.TravelDestination; savings: s.SavingsGoal | null; actions?: ReactNode; shared?: boolean }) {
  const st = DESTINATION_STATUS_LABEL[d.status];
  return (
    <article className="lift group overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      <div className={cn("relative h-36 overflow-hidden", `pop-${st.tone}`)}>
        {d.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={d.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover transition-transform duration-500 group-hover:scale-105" />
        ) : (
          <div className="goal-tint flex size-full items-center justify-center text-5xl" aria-hidden>
            {d.emoji}
          </div>
        )}
        <span className="absolute top-2 left-2 rounded-full bg-surface/90 px-2 py-0.5 text-xs font-medium shadow-sm">
          <span className="goal-fill mr-1 inline-block size-2 rounded-full" aria-hidden />
          {st.label}
        </span>
        {shared ? (
          <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-surface/90 px-2 py-0.5 text-xs shadow-sm">
            <Users size={11} aria-hidden /> Shared
          </span>
        ) : null}
      </div>
      <div className="space-y-1.5 p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-semibold">
              <span aria-hidden>{d.emoji}</span> {d.name}
            </h3>
            <p className="truncate text-xs text-muted">{[d.country, d.status === "visited" && d.visitedOn ? `visited ${formatDate(d.visitedOn, "LLL yyyy")}` : d.bestTime ? `best ${d.bestTime}` : ""].filter(Boolean).join(" · ") || "\u00a0"}</p>
          </div>
          {d.estimatedCost ? <span className="shrink-0 text-sm font-medium tabular-nums">~{formatMoney(d.estimatedCost, d.currency, { compact: true })}</span> : null}
        </div>
        {savings ? (
          <div>
            <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div className="pop-green goal-fill h-full rounded-full" style={{ width: `${Math.min(100, (savings.savedAmount / savings.targetAmount) * 100)}%` }} />
            </div>
            <p className="mt-0.5 text-xs text-muted tabular-nums">
              {formatMoney(savings.savedAmount, savings.currency, { compact: true })} of {formatMoney(savings.targetAmount, savings.currency, { compact: true })} saved
            </p>
          </div>
        ) : null}
        {actions ? <div className="flex flex-wrap items-center gap-1 pt-1">{actions}</div> : null}
      </div>
    </article>
  );
}

type TripRow = { trip: s.Trip; destination: s.TravelDestination | null; ready: ReturnType<typeof readiness>; money: ReturnType<typeof tripMoney>; phase: string };

export function TripCard({ t, today }: { t: TripRow; today: string }) {
  const { trip, destination, ready, money } = t;
  const len = tripLength(trip);
  return (
    <Link href={`/lifestyle/travel/trips/${trip.id}`} className={cn("lift group block overflow-hidden rounded-2xl border border-border bg-surface shadow-sm")}>
      <div className="pop-indigo goal-tint relative flex h-20 items-center gap-3 overflow-hidden px-4">
        {destination?.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={destination.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 size-full object-cover opacity-40" />
        ) : null}
        <span className="relative text-3xl" aria-hidden>
          {trip.emoji}
        </span>
        <div className="relative min-w-0">
          <p className="truncate font-semibold group-hover:underline">{trip.title}</p>
          <p className="text-xs text-fg/80">{tripCountdown(trip, today)}</p>
        </div>
      </div>
      <div className="space-y-2 p-4 text-sm">
        <p className="flex items-center gap-1.5 text-muted">
          <CalendarDays size={13} aria-hidden /> {tripDates(trip)} · {len.days} day{len.days === 1 ? "" : "s"}
        </p>
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <p className="text-muted">Ready</p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div className="pop-teal goal-fill h-full rounded-full" style={{ width: `${ready.pct}%` }} />
            </div>
            <p className="mt-0.5 tabular-nums">{ready.total ? `${ready.done}/${ready.total}` : "nothing to do yet"}</p>
          </div>
          <div>
            <p className="text-muted">Spent</p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div className={cn("h-full rounded-full", money.state === "over" ? "bg-[var(--pop-coral)]" : money.state === "near" ? "bg-[var(--pop-orange)]" : "bg-[var(--pop-green)]")} style={{ width: `${money.budget ? money.pct : 0}%` }} />
            </div>
            <p className="mt-0.5 tabular-nums">
              {formatMoney(money.spent, trip.currency, { compact: true })}
              {money.budget ? ` of ${formatMoney(money.budget, trip.currency, { compact: true })}` : ""}
            </p>
          </div>
        </div>
      </div>
    </Link>
  );
}
