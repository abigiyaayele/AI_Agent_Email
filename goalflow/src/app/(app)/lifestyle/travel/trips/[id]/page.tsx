import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ArrowLeft, CalendarDays, Clock, MapPin, Users } from "lucide-react";
import { Badge, Card, CardHeader, cn } from "@/components/ui";
import {
  CancelTripButton,
  DeleteItemButton,
  DeleteTripButton,
  ItemTick,
  LeaveTripButton,
  PackingPresetButton,
  RemoveFriendButton,
  SaveForButton,
  TripButton,
  TripExpenseButton,
  TripInviteBox,
  TripItemButton,
  type ItemValues,
} from "@/components/travel/travel-client";
import { TravelHeader, tripDates } from "@/components/travel/travel-bits";
import { BOOKING_KIND_LABEL, DOC_KIND_LABEL, PACK_CATEGORIES, PACK_CATEGORY_LABEL, type BookingKind, type DocKind } from "@/lib/constants";
import { formatMoney } from "@/lib/domain/money";
import { formatDate, todayIn } from "@/lib/domain/periods";
import { tripCountdown, tripDates as eachTripDate, tripLength } from "@/lib/domain/travel";
import { env } from "@/lib/env";
import { PersonDot } from "@/components/household/person-dot";
import { requireAuth } from "@/server/auth/session";
import type * as s from "@/server/db/schema";
import { TravelError, listDestinations, tripDetail } from "@/server/services/travel";

export const metadata = { title: "Trip · Travel" };

const FRIEND_COLORS = ["orange", "teal", "pink", "green", "sky"] as const;

const values = (i: s.TripItem): ItemValues => ({ id: i.id, kind: i.kind, title: i.title, category: i.category, date: i.date, time: i.time, location: i.location, cost: i.cost, expiresOn: i.expiresOn, done: i.done, notes: i.notes });

export default async function TripPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const { user, prefs } = await requireAuth();
  const today = todayIn(prefs.timezone);
  const [t, { destinations }] = await Promise.all([
    tripDetail(user.id, id, today).catch((e) => {
      if (e instanceof TravelError) return null;
      throw e;
    }),
    listDestinations(user.id),
  ]);
  if (!t) notFound();
  const { trip, items, money, ready } = t;
  const cur = trip.currency;
  const days = eachTripDate(trip);
  const plans = items.filter((i) => i.kind === "plan");
  const bookings = items.filter((i) => i.kind === "booking");
  const packing = items.filter((i) => i.kind === "pack");
  const docs = items.filter((i) => i.kind === "doc");
  const warnBy = new Map(t.warnings.map((w) => [w.item.id, w.warning]));
  const len = tripLength(trip);
  const unconverted = Object.entries(t.unconverted);
  const origin = env().APP_URL.replace(/\/$/, "");

  return (
    <div className="space-y-5">
      <TravelHeader
        title={
          <span className="inline-flex items-center gap-2">
            <span aria-hidden>{trip.emoji}</span> {trip.title}
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1">
              <CalendarDays size={13} aria-hidden /> {tripDates(trip)} · {len.days} day{len.days === 1 ? "" : "s"}
            </span>
            {t.destination ? (
              <span className="inline-flex items-center gap-1">
                <MapPin size={13} aria-hidden /> {t.destination.name}
                {t.destination.country ? `, ${t.destination.country}` : ""}
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1">
              <Users size={13} aria-hidden /> {trip.travelers} {trip.travelers === 1 ? "traveller" : "travellers"}
              {trip.householdId ? " · shared with your household" : ""}
              {t.people.friends.length ? ` · ${t.people.friends.length} friend${t.people.friends.length === 1 ? "" : "s"} joined` : ""}
            </span>
            <Badge tone={t.phase === "ongoing" ? "accent" : t.phase === "cancelled" ? "danger" : "neutral"}>{tripCountdown(trip, today)}</Badge>
          </span>
        }
        actions={
          <>
            <Link href="/lifestyle/travel/trips" className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
              <ArrowLeft size={14} aria-hidden /> All trips
            </Link>
            <TripButton
              v={{ id: trip.id, title: trip.title, emoji: trip.emoji, destinationId: trip.destinationId, startDate: trip.startDate, endDate: trip.endDate, travelers: trip.travelers, currency: cur, budget: trip.budget, notes: trip.notes, shared: Boolean(trip.householdId), owner: t.mine }}
              destinations={destinations.map((d) => ({ id: d.id, name: d.name, emoji: d.emoji }))}
              canShare={Boolean(t.ctx.householdId)}
              today={today}
              currency={cur}
            />
            {t.phase !== "done" ? <CancelTripButton id={trip.id} cancelled={Boolean(trip.cancelledAt)} /> : null}
            {t.mine ? <DeleteTripButton id={trip.id} title={trip.title} /> : null}
          </>
        }
      />

      {t.warnings.length ? (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger-soft p-3 text-sm">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-danger" aria-hidden />
          <p>
            {t.warnings.map((w) => `${w.item.title} ${w.warning === "expired" ? "runs out before the trip ends" : "expires within 6 months of your return"}`).join(". ")}. Renew it before you travel.
          </p>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <Card>
            <CardHeader title="Day by day" subtitle={trip.notes || "What you'll do each day."} action={<TripItemButton tripId={trip.id} kind="plan" trip={trip} currency={cur} defaultDate={today >= trip.startDate && today <= trip.endDate ? today : trip.startDate} />} />
            <ol className="space-y-4">
              {days.map((d, n) => {
                const dayPlans = plans.filter((p) => p.date === d);
                return (
                  <li key={d} className="flex gap-3">
                    <div className={cn("flex w-12 shrink-0 flex-col items-center rounded-xl py-1.5", d === today ? "bg-accent text-accent-fg" : "bg-surface-2")}>
                      <span className="text-[11px] uppercase">{formatDate(d, "ccc")}</span>
                      <span className="text-lg leading-tight font-semibold">{formatDate(d, "d")}</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-muted">Day {n + 1}</p>
                      {dayPlans.length ? (
                        <ul className="mt-1 space-y-1.5">
                          {dayPlans.map((p) => (
                            <li key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg border border-border px-3 py-2">
                              <ItemTick id={p.id} title={p.title} done={p.done} />
                              <div className="min-w-0 flex-1">
                                <p className={cn("text-sm font-medium", p.done && "text-muted line-through")}>{p.title}</p>
                                <p className="flex flex-wrap gap-x-2 text-xs text-muted">
                                  {p.time ? (
                                    <span className="inline-flex items-center gap-0.5">
                                      <Clock size={11} aria-hidden /> {p.time}
                                    </span>
                                  ) : null}
                                  {p.location ? (
                                    <span className="inline-flex items-center gap-0.5">
                                      <MapPin size={11} aria-hidden /> {p.location}
                                    </span>
                                  ) : null}
                                  {p.cost ? <span>~{formatMoney(p.cost, cur)}</span> : null}
                                  {p.notes ? <span>{p.notes}</span> : null}
                                </p>
                              </div>
                              <TripItemButton tripId={trip.id} kind="plan" trip={trip} currency={cur} v={values(p)} />
                              <DeleteItemButton id={p.id} title={p.title} />
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1 text-sm text-muted">{n === 0 ? "Travel day? Add what's planned." : "Free day."}</p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
            {days.length < len.days ? <p className="mt-3 text-xs text-muted">Showing the first {days.length} days.</p> : null}
          </Card>

          <Card>
            <CardHeader title="Bookings" subtitle="Flights, stays, transport and activities. Tick them when confirmed." action={<TripItemButton tripId={trip.id} kind="booking" trip={trip} currency={cur} />} />
            {bookings.length ? (
              <ul className="divide-y divide-border">
                {bookings.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                    <ItemTick id={b.id} title={b.title} done={b.done} verb="Confirmed" />
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="text-sm font-medium">
                        <span aria-hidden>{BOOKING_KIND_LABEL[b.category as BookingKind]?.split(" ")[0]}</span> {b.title}
                      </p>
                      <p className="text-xs text-muted">{[b.date ? formatDate(b.date, "ccc d LLL") : "", b.time ?? "", b.location, b.notes].filter(Boolean).join(" · ") || (b.done ? "Confirmed" : "Not booked yet")}</p>
                    </div>
                    {b.cost ? <span className="text-sm tabular-nums">{formatMoney(b.cost, cur)}</span> : null}
                    <TripItemButton tripId={trip.id} kind="booking" trip={trip} currency={cur} v={values(b)} />
                    <DeleteItemButton id={b.id} title={b.title} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Add what you need to book. Their costs count as planned spending.</p>
            )}
          </Card>

          <Card>
            <CardHeader title="Expenses" subtitle="Recorded in each person's Money & Budgeting under Travel." action={t.phase !== "cancelled" ? <TripExpenseButton tripId={trip.id} currency={cur} today={today} /> : undefined} />
            {t.expenses.length ? (
              <ul className="divide-y divide-border">
                {t.expenses.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{e.title || "Expense"}</span>
                    <span className="text-xs text-muted">
                      {e.by} · {formatDate(e.date, "d LLL")}
                    </span>
                    <span className="tabular-nums">{formatMoney(e.amount, e.currency)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Nothing spent yet.</p>
            )}
            {unconverted.length ? <p className="mt-2 text-xs text-muted">Not counted in the total: {unconverted.map(([c, v]) => formatMoney(v, c)).join(", ")} (add an exchange rate in Money & Budgeting settings).</p> : null}
          </Card>
        </div>

        <aside className="space-y-5">
          <Card>
            <CardHeader title="Travelling together" subtitle={t.people.friends.length ? undefined : "Invite friends to plan this trip with you."} />
            <ul className="space-y-2 text-sm">
              <li className="flex items-center gap-2">
                <PersonDot p={{ name: t.people.owner.name, color: "indigo" }} />
                <span className="flex-1">{t.people.owner.userId === user.id ? "You" : t.people.owner.name}</span>
                <Badge>Planner</Badge>
              </li>
              {t.people.friends.map((f, n) => (
                <li key={f.userId} className="flex items-center gap-2">
                  <PersonDot p={{ name: f.name, color: FRIEND_COLORS[n % FRIEND_COLORS.length]! }} />
                  <span className="flex-1">{f.userId === user.id ? "You" : f.name}</span>
                  {t.mine ? <RemoveFriendButton tripId={trip.id} userId={f.userId} name={f.name} /> : null}
                </li>
              ))}
            </ul>
            {t.phase !== "done" && t.phase !== "cancelled" ? (
              <div className="mt-4">
                <TripInviteBox tripId={trip.id} origin={origin} title={trip.title} />
              </div>
            ) : null}
            {t.joined ? (
              <div className="mt-3">
                <LeaveTripButton tripId={trip.id} />
              </div>
            ) : null}
          </Card>

          <Card>
            <CardHeader title="Budget" />
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">Budget</dt>
                <dd className="tabular-nums">{money.budget !== null ? formatMoney(money.budget, cur) : "Not set"}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">Planned (bookings and plans)</dt>
                <dd className={cn("tabular-nums", money.budget !== null && money.planned > money.budget && "text-danger")}>{formatMoney(money.planned, cur)}</dd>
              </div>
              <div className="flex justify-between font-semibold">
                <dt>Spent</dt>
                <dd className={cn("tabular-nums", money.state === "over" && "text-danger")}>{formatMoney(money.spent, cur)}</dd>
              </div>
            </dl>
            {money.budget ? (
              <>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2">
                  <div className={cn("h-full rounded-full transition-[width]", money.state === "over" ? "bg-[var(--pop-coral)]" : money.state === "near" ? "bg-[var(--pop-orange)]" : "bg-[var(--pop-green)]")} style={{ width: `${money.pct}%` }} />
                </div>
                <p className={cn("mt-1 text-xs", money.state === "over" ? "text-danger" : "text-muted")}>{money.left !== null && money.left < 0 ? `${formatMoney(-money.left, cur)} over budget` : `${formatMoney(money.left ?? 0, cur)} left`}</p>
              </>
            ) : null}
            <div className="mt-4 border-t border-border pt-3">
              {t.savings ? (
                <>
                  <p className="flex justify-between text-sm">
                    <span className="font-medium">
                      {t.savings.emoji} Savings: {t.savings.name}
                    </span>
                  </p>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div className="pop-green goal-fill h-full rounded-full" style={{ width: `${Math.min(100, (t.savings.savedAmount / t.savings.targetAmount) * 100)}%` }} />
                  </div>
                  <p className="mt-0.5 text-xs text-muted tabular-nums">
                    {formatMoney(t.savings.savedAmount, t.savings.currency)} of {formatMoney(t.savings.targetAmount, t.savings.currency)} ·{" "}
                    <Link href="/lifestyle/money/goals" className="underline">
                      add to it
                    </Link>
                  </p>
                </>
              ) : t.phase === "upcoming" ? (
                <SaveForButton kind="trip" id={trip.id} name={trip.title} currency={cur} amount={money.budget ?? (money.planned || null)} byDate={trip.startDate} />
              ) : null}
            </div>
          </Card>

          <Card>
            <CardHeader title={`Ready · ${ready.pct}%`} subtitle={`${ready.pack.done}/${ready.pack.total} packed · ${ready.doc.done}/${ready.doc.total} documents · ${ready.booking.done}/${ready.booking.total} booked`} />
            <div className="h-2 overflow-hidden rounded-full bg-surface-2">
              <div className="pop-teal goal-fill h-full rounded-full transition-[width]" style={{ width: `${ready.pct}%` }} />
            </div>
          </Card>

          <Card>
            <CardHeader title="Documents" action={<TripItemButton tripId={trip.id} kind="doc" trip={trip} currency={cur} label="Add" />} />
            {docs.length ? (
              <ul className="space-y-2">
                {docs.map((d) => {
                  const w = warnBy.get(d.id);
                  return (
                    <li key={d.id} className="flex items-center gap-2">
                      <ItemTick id={d.id} title={d.title} done={d.done} verb="Ready" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm">
                          <span aria-hidden>{DOC_KIND_LABEL[d.category as DocKind]?.split(" ")[0]}</span> {d.title}
                        </p>
                        {d.expiresOn || d.notes ? (
                          <p className={cn("text-xs", w ? "font-medium text-danger" : "text-muted")}>{[d.expiresOn ? `expires ${formatDate(d.expiresOn, "d LLL yyyy")}` : "", d.notes].filter(Boolean).join(" · ")}</p>
                        ) : null}
                      </div>
                      <TripItemButton tripId={trip.id} kind="doc" trip={trip} currency={cur} v={values(d)} />
                      <DeleteItemButton id={d.id} title={d.title} />
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">Passport, visa, tickets, insurance… GoalFlow checks expiry dates against the trip.</p>
            )}
          </Card>

          <Card>
            <CardHeader title="Packing" action={<TripItemButton tripId={trip.id} kind="pack" trip={trip} currency={cur} label="Add" />} />
            {packing.length ? (
              <div className="space-y-3">
                {PACK_CATEGORIES.map((c) => {
                  const rows = packing.filter((p) => p.category === c);
                  if (!rows.length) return null;
                  return (
                    <div key={c}>
                      <h3 className="mb-1 text-xs font-semibold text-muted">{PACK_CATEGORY_LABEL[c]}</h3>
                      <ul className="space-y-1">
                        {rows.map((p) => (
                          <li key={p.id} className="flex items-center gap-2">
                            <ItemTick id={p.id} title={p.title} done={p.done} verb="Packed" />
                            <span className={cn("min-w-0 flex-1 truncate text-sm", p.done && "text-muted line-through")}>{p.title}</span>
                            <DeleteItemButton id={p.id} title={p.title} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-muted">Nothing on the list yet.</p>
                <PackingPresetButton tripId={trip.id} />
              </div>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
