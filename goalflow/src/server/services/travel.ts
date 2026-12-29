import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { DateTime } from "luxon";
import { PACKING_PRESET, type Currency } from "@/lib/constants";
import { round2, toBase } from "@/lib/domain/money";
import { todayIn } from "@/lib/domain/periods";
import { documentWarning, monthlyToSave, readiness, tripMoney, tripPhase } from "@/lib/domain/travel";
import type { DestinationInput, TripExpenseInput, TripInput, TripItemInput } from "@/lib/validation/travel";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { deliverNotification } from "@/server/notifications/deliver";
import { audit } from "./audit";
import { myHousehold } from "./household";
import { createCategory, createSavingsGoal, createTransaction, moneySetup } from "./money";

export class TravelError extends Error {
  constructor(
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

/** Who the person is for travel: themselves, plus their household for anything shared with it. */
async function travelCtx(userId: string) {
  const [hh, joined] = await Promise.all([myHousehold(userId), db().select({ id: s.tripMembers.tripId }).from(s.tripMembers).where(eq(s.tripMembers.userId, userId))]);
  return { userId, householdId: hh?.household.id ?? null, household: hh, joinedTripIds: joined.map((j) => j.id) };
}
type Ctx = Awaited<ReturnType<typeof travelCtx>>;

function visible(t: { userId: AnyPgColumn; householdId: AnyPgColumn }, ctx: Ctx): SQL {
  return ctx.householdId ? or(eq(t.userId, ctx.userId), eq(t.householdId, ctx.householdId))! : eq(t.userId, ctx.userId);
}

/** Trips the person planned, shared with their household, or joined from an invite. */
function visibleTrip(ctx: Ctx): SQL {
  const base = visible(s.trips, ctx);
  return ctx.joinedTripIds.length ? or(base, inArray(s.trips.id, ctx.joinedTripIds))! : base;
}

/** Converts between currencies with the viewer's own exchange rates (null when a rate is missing). */
function converter(settings: { currency: string; rates: Record<string, number> }) {
  return (amount: number, from: string, to: string) => {
    if (from === to) return amount;
    const inBase = toBase(amount, from, settings.currency, settings.rates);
    if (inBase === null) return null;
    if (to === settings.currency) return inBase;
    const r = settings.rates[to];
    return r && r > 0 ? round2(inBase / r) : null;
  };
}

// ---------------------------------------------------------------- destinations

export async function listDestinations(userId: string) {
  const ctx = await travelCtx(userId);
  const rows = await db()
    .select()
    .from(s.travelDestinations)
    .where(visible(s.travelDestinations, ctx))
    .orderBy(sql`case ${s.travelDestinations.status} when 'booked' then 0 when 'planning' then 1 when 'dream' then 2 else 3 end`, desc(s.travelDestinations.createdAt));
  return { ctx, destinations: rows };
}

async function getDestination(ctx: Ctx, id: string) {
  const [d] = await db()
    .select()
    .from(s.travelDestinations)
    .where(and(eq(s.travelDestinations.id, id), visible(s.travelDestinations, ctx)));
  if (!d) throw new TravelError("Destination not found.");
  return d;
}

function destValues(input: DestinationInput, ctx: Ctx) {
  const { shared, ...rest } = input;
  return { ...rest, householdId: shared ? ctx.householdId : null, visitedOn: rest.status === "visited" ? rest.visitedOn : null };
}

export async function createDestination(userId: string, input: DestinationInput) {
  const ctx = await travelCtx(userId);
  const [d] = await db().insert(s.travelDestinations).values({ userId, ...destValues(input, ctx) }).returning();
  return d!;
}

export async function updateDestination(userId: string, id: string, input: DestinationInput) {
  const ctx = await travelCtx(userId);
  const d = await getDestination(ctx, id);
  // Only the owner decides whether it's shared; others keep its current setting.
  const v = destValues(input, ctx);
  await db()
    .update(s.travelDestinations)
    .set({ ...v, householdId: d.userId === userId ? v.householdId : d.householdId })
    .where(eq(s.travelDestinations.id, id));
}

export async function setDestinationStatus(userId: string, id: string, status: s.TravelDestination["status"], today: string) {
  const ctx = await travelCtx(userId);
  const d = await getDestination(ctx, id);
  await db()
    .update(s.travelDestinations)
    .set({ status, visitedOn: status === "visited" ? (d.visitedOn ?? today) : null })
    .where(eq(s.travelDestinations.id, id));
}

export async function deleteDestination(userId: string, id: string) {
  const ctx = await travelCtx(userId);
  const d = await getDestination(ctx, id);
  if (d.userId !== userId) throw new TravelError("Only the person who added it can delete it.");
  await db().delete(s.travelDestinations).where(eq(s.travelDestinations.id, id));
}

/** A savings goal for a destination or trip, in Money & Budgeting, ready by the date given. */
export async function startSavingFor(userId: string, target: { kind: "destination" | "trip"; id: string }, input: { amount: number; byDate: string | null }, today: string) {
  const ctx = await travelCtx(userId);
  const rec =
    target.kind === "trip"
      ? await getTrip(ctx, target.id).then((t) => ({ name: t.title, emoji: t.emoji, currency: t.currency, date: t.startDate, ownerId: t.userId, savingsGoalId: t.savingsGoalId }))
      : await getDestination(ctx, target.id).then((d) => ({ name: d.name, emoji: d.emoji, currency: d.currency, date: null as string | null, ownerId: d.userId, savingsGoalId: d.savingsGoalId }));
  if (rec.savingsGoalId) throw new TravelError("There's already a savings goal for this.");
  const byDate = input.byDate ?? rec.date;
  const g = await createSavingsGoal(
    userId,
    {
      name: `${target.kind === "trip" ? "" : "Trip to "}${rec.name}`,
      emoji: rec.emoji,
      color: "sky",
      currency: rec.currency as Currency,
      targetAmount: input.amount,
      savedAmount: 0,
      targetDate: byDate,
      monthlyContribution: byDate ? monthlyToSave(input.amount, 0, today, byDate) : null,
      priority: "medium",
      notes: "Made from Travel.",
      linkGoal: false,
    },
    today,
  );
  if (target.kind === "trip") await db().update(s.trips).set({ savingsGoalId: g.id }).where(eq(s.trips.id, target.id));
  else await db().update(s.travelDestinations).set({ savingsGoalId: g.id }).where(eq(s.travelDestinations.id, target.id));
  return g;
}

async function savingsFor(ids: (string | null)[]) {
  const list = ids.filter((x): x is string => Boolean(x));
  if (!list.length) return new Map<string, s.SavingsGoal>();
  const rows = await db().select().from(s.savingsGoals).where(inArray(s.savingsGoals.id, list));
  return new Map(rows.map((g) => [g.id, g]));
}

// ---------------------------------------------------------------- trips

async function getTrip(ctx: Ctx, id: string) {
  const [t] = await db()
    .select()
    .from(s.trips)
    .where(and(eq(s.trips.id, id), visibleTrip(ctx)));
  if (!t) throw new TravelError("Trip not found.");
  return t;
}

export async function createTrip(userId: string, input: TripInput, opts: { packing?: boolean } = {}) {
  const ctx = await travelCtx(userId);
  const { shared, ...rest } = input;
  if (rest.destinationId) await getDestination(ctx, rest.destinationId);
  return db().transaction(async (tx) => {
    const [t] = await tx
      .insert(s.trips)
      .values({ userId, ...rest, householdId: shared ? ctx.householdId : null })
      .returning();
    if (opts.packing) await tx.insert(s.tripItems).values(PACKING_PRESET.map((p, i) => ({ tripId: t!.id, kind: "pack" as const, title: p.title, category: p.category, sortOrder: i })));
    // Planning a trip to a dream destination moves it on to "planning".
    if (rest.destinationId) await tx.update(s.travelDestinations).set({ status: "planning" }).where(and(eq(s.travelDestinations.id, rest.destinationId), eq(s.travelDestinations.status, "dream")));
    await audit(tx, userId, "trip", t!.id, "created", { title: t!.title });
    return t!;
  });
}

export async function updateTrip(userId: string, id: string, input: TripInput) {
  const ctx = await travelCtx(userId);
  const t = await getTrip(ctx, id);
  const { shared, ...rest } = input;
  if (rest.destinationId) await getDestination(ctx, rest.destinationId);
  await db()
    .update(s.trips)
    .set({ ...rest, householdId: t.userId === userId ? (shared ? ctx.householdId : null) : t.householdId })
    .where(eq(s.trips.id, id));
}

export async function setTripCancelled(userId: string, id: string, cancelled: boolean) {
  const ctx = await travelCtx(userId);
  await getTrip(ctx, id);
  await db()
    .update(s.trips)
    .set({ cancelledAt: cancelled ? new Date() : null })
    .where(eq(s.trips.id, id));
}

export async function deleteTrip(userId: string, id: string) {
  const ctx = await travelCtx(userId);
  const t = await getTrip(ctx, id);
  if (t.userId !== userId) throw new TravelError("Only the person who planned it can delete it.");
  // Expenses stay in Money & Budgeting; they just lose the link.
  await db().delete(s.trips).where(eq(s.trips.id, id));
}

// ---------------------------------------------------------------- travel friends

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** Everyone on a trip: who planned it, its household (if shared) and friends who joined by link. */
async function tripPeople(trip: s.Trip) {
  const [members, household] = await Promise.all([
    db().select({ userId: s.tripMembers.userId, name: s.users.name, joinedAt: s.tripMembers.joinedAt }).from(s.tripMembers).innerJoin(s.users, eq(s.users.id, s.tripMembers.userId)).where(eq(s.tripMembers.tripId, trip.id)).orderBy(asc(s.tripMembers.joinedAt)),
    trip.householdId
      ? db().select({ userId: s.householdMembers.userId }).from(s.householdMembers).where(and(eq(s.householdMembers.householdId, trip.householdId), eq(s.householdMembers.active, true)))
      : Promise.resolve([] as { userId: string | null }[]),
  ]);
  const [owner] = await db().select({ name: s.users.name }).from(s.users).where(eq(s.users.id, trip.userId));
  return {
    owner: { userId: trip.userId, name: owner?.name ?? "Trip planner" },
    friends: members,
    /** Every account that should hear about the trip. */
    userIds: [...new Set([trip.userId, ...members.map((m) => m.userId), ...household.map((h) => h.userId).filter((u): u is string => Boolean(u))])],
  };
}

/** A link friends can use to join this one trip, up to 10 times within 14 days. Returns the raw token once. */
export async function createTripInvite(userId: string, tripId: string, now = new Date()) {
  const ctx = await travelCtx(userId);
  const t = await getTrip(ctx, tripId);
  if (t.cancelledAt) throw new TravelError("This trip is cancelled. Restore it to invite friends.");
  const token = randomBytes(24).toString("base64url");
  await db().insert(s.tripInvites).values({ tripId, createdBy: userId, tokenHash: hashToken(token), expiresAt: new Date(now.getTime() + 14 * 86400_000) });
  return token;
}

export async function revokeTripInvites(userId: string, tripId: string) {
  const ctx = await travelCtx(userId);
  await getTrip(ctx, tripId);
  await db().update(s.tripInvites).set({ revokedAt: new Date() }).where(and(eq(s.tripInvites.tripId, tripId), isNull(s.tripInvites.revokedAt)));
}

async function findTripInvite(token: string, now: Date) {
  const [inv] = await db().select().from(s.tripInvites).where(eq(s.tripInvites.tokenHash, hashToken(token)));
  if (!inv || inv.revokedAt || inv.expiresAt < now || inv.uses >= inv.maxUses) return null;
  return inv;
}

/** What the join page shows. Null for a bad, expired or used-up link. */
export async function tripInvitePreview(token: string, now = new Date()) {
  const inv = await findTripInvite(token, now);
  if (!inv) return null;
  const [t] = await db().select().from(s.trips).where(eq(s.trips.id, inv.tripId));
  if (!t || t.cancelledAt) return null;
  const people = await tripPeople(t);
  const [dest] = t.destinationId ? await db().select({ name: s.travelDestinations.name, country: s.travelDestinations.country }).from(s.travelDestinations).where(eq(s.travelDestinations.id, t.destinationId)) : [];
  return { title: t.title, emoji: t.emoji, startDate: t.startDate, endDate: t.endDate, destination: dest ? [dest.name, dest.country].filter(Boolean).join(", ") : null, people: [people.owner.name, ...people.friends.map((f) => f.name)] };
}

/** Joins a trip from a link. Joining doesn't add the person to anyone's household. */
export async function acceptTripInvite(userId: string, token: string, now = new Date()) {
  const inv = await findTripInvite(token, now);
  if (!inv) throw new TravelError("This invitation has expired or been used up. Ask for a new link.");
  const ctx = await travelCtx(userId);
  const [seen] = await db().select({ id: s.trips.id }).from(s.trips).where(and(eq(s.trips.id, inv.tripId), visibleTrip(ctx)));
  if (seen) return inv.tripId;
  return db().transaction(async (tx) => {
    const [used] = await tx
      .update(s.tripInvites)
      .set({ uses: sql`${s.tripInvites.uses} + 1` })
      .where(and(eq(s.tripInvites.id, inv.id), sql`${s.tripInvites.uses} < ${s.tripInvites.maxUses}`))
      .returning();
    if (!used) throw new TravelError("This invitation has been used up. Ask for a new link.");
    await tx.insert(s.tripMembers).values({ tripId: inv.tripId, userId }).onConflictDoNothing();
    await audit(tx, userId, "trip", inv.tripId, "joined", {});
    return inv.tripId;
  });
}

/** A friend leaves a trip they joined. Their expenses stay in their own Money & Budgeting. */
export async function leaveTrip(userId: string, tripId: string) {
  const [gone] = await db().delete(s.tripMembers).where(and(eq(s.tripMembers.tripId, tripId), eq(s.tripMembers.userId, userId))).returning();
  if (!gone) throw new TravelError("You haven't joined this trip.");
  await db().update(s.moneyTransactions).set({ tripId: null }).where(and(eq(s.moneyTransactions.tripId, tripId), eq(s.moneyTransactions.userId, userId)));
}

/** The person who planned the trip removes a friend from it. */
export async function removeTripFriend(userId: string, tripId: string, friendId: string) {
  const ctx = await travelCtx(userId);
  const t = await getTrip(ctx, tripId);
  if (t.userId !== userId) throw new TravelError("Only the person who planned the trip can remove friends.");
  await db().delete(s.tripMembers).where(and(eq(s.tripMembers.tripId, tripId), eq(s.tripMembers.userId, friendId)));
  await db().update(s.moneyTransactions).set({ tripId: null }).where(and(eq(s.moneyTransactions.tripId, tripId), eq(s.moneyTransactions.userId, friendId)));
}

/** When a trip ends, its destination counts as visited. */
async function markVisited(trip: s.Trip, today: string) {
  if (!trip.destinationId || trip.cancelledAt || trip.endDate >= today) return;
  await db()
    .update(s.travelDestinations)
    .set({ status: "visited", visitedOn: trip.endDate })
    .where(and(eq(s.travelDestinations.id, trip.destinationId), sql`${s.travelDestinations.status} <> 'visited'`));
}

/** What each trip has spent, in the trip's currency, from everyone's linked expenses. */
async function spentByTrip(userId: string, list: s.Trip[]) {
  const out = new Map<string, { spent: number; unconverted: Record<string, number> }>();
  if (!list.length) return out;
  const settings = await moneySetup(userId);
  const conv = converter(settings);
  const rows = await db()
    .select({ tripId: s.moneyTransactions.tripId, amount: s.moneyTransactions.amount, currency: s.moneyTransactions.currency })
    .from(s.moneyTransactions)
    .where(and(inArray(s.moneyTransactions.tripId, list.map((t) => t.id)), eq(s.moneyTransactions.kind, "expense")));
  for (const t of list) out.set(t.id, { spent: 0, unconverted: {} });
  const byId = new Map(list.map((t) => [t.id, t]));
  for (const r of rows) {
    const t = byId.get(r.tripId!)!;
    const o = out.get(t.id)!;
    const v = conv(r.amount, r.currency, t.currency);
    if (v === null) o.unconverted[r.currency] = round2((o.unconverted[r.currency] ?? 0) + r.amount);
    else o.spent = round2(o.spent + v);
  }
  return out;
}

/** `sync: false` only reads (for the assistant); by default a finished trip marks its destination visited. */
export async function listTrips(userId: string, today: string, opts: { sync?: boolean } = {}) {
  const ctx = await travelCtx(userId);
  const rows = await db().select().from(s.trips).where(visibleTrip(ctx)).orderBy(asc(s.trips.startDate));
  if (opts.sync !== false) for (const t of rows) await markVisited(t, today);
  const ids = rows.map((t) => t.id);
  const [items, spent, savings, dests] = await Promise.all([
    ids.length ? db().select().from(s.tripItems).where(inArray(s.tripItems.tripId, ids)) : Promise.resolve([] as s.TripItem[]),
    spentByTrip(userId, rows),
    savingsFor(rows.map((t) => t.savingsGoalId)),
    db()
      .select()
      .from(s.travelDestinations)
      .where(or(visible(s.travelDestinations, ctx), inArray(s.travelDestinations.id, [...new Set(rows.map((t) => t.destinationId).filter((d): d is string => Boolean(d)))].concat("00000000-0000-0000-0000-000000000000")))),
  ]);
  const destById = new Map(dests.map((d) => [d.id, d]));
  return {
    ctx,
    trips: rows.map((t) => {
      const its = items.filter((i) => i.tripId === t.id);
      return {
        trip: t,
        phase: tripPhase(t, today),
        destination: t.destinationId ? (destById.get(t.destinationId) ?? null) : null,
        ready: readiness(its),
        money: tripMoney(t.budget, its, spent.get(t.id)?.spent ?? 0),
        savings: t.savingsGoalId ? (savings.get(t.savingsGoalId) ?? null) : null,
      };
    }),
  };
}

export async function tripDetail(userId: string, id: string, today: string) {
  const ctx = await travelCtx(userId);
  const trip = await getTrip(ctx, id);
  await markVisited(trip, today);
  const [items, expenses, spent, savings, dest] = await Promise.all([
    db().select().from(s.tripItems).where(eq(s.tripItems.tripId, id)).orderBy(asc(s.tripItems.date), asc(s.tripItems.time), asc(s.tripItems.sortOrder), asc(s.tripItems.createdAt)),
    db()
      .select({ txn: s.moneyTransactions, by: s.users.name })
      .from(s.moneyTransactions)
      .innerJoin(s.users, eq(s.users.id, s.moneyTransactions.userId))
      .where(eq(s.moneyTransactions.tripId, id))
      .orderBy(desc(s.moneyTransactions.date), desc(s.moneyTransactions.createdAt)),
    spentByTrip(userId, [trip]),
    savingsFor([trip.savingsGoalId]),
    trip.destinationId ? db().select().from(s.travelDestinations).where(eq(s.travelDestinations.id, trip.destinationId)) : Promise.resolve([]),
  ]);
  const people = await tripPeople(trip);
  const sp = spent.get(id)!;
  return {
    ctx,
    trip,
    phase: tripPhase(trip, today),
    destination: dest[0] ?? null,
    items,
    expenses: expenses.map((e) => ({ ...e.txn, by: e.txn.userId === userId ? "You" : e.by })),
    ready: readiness(items),
    money: tripMoney(trip.budget, items, sp.spent),
    unconverted: sp.unconverted,
    savings: trip.savingsGoalId ? (savings.get(trip.savingsGoalId) ?? null) : null,
    warnings: items.filter((i) => i.kind === "doc").map((d) => ({ item: d, warning: documentWarning(d, trip) })).filter((x) => x.warning),
    mine: trip.userId === userId,
    people,
    /** Joined from an invite link (rather than planning it or sharing a household). */
    joined: ctx.joinedTripIds.includes(trip.id) && trip.userId !== userId,
  };
}

// ---------------------------------------------------------------- trip items

async function getItem(ctx: Ctx, id: string) {
  const [row] = await db()
    .select({ item: s.tripItems, trip: s.trips })
    .from(s.tripItems)
    .innerJoin(s.trips, eq(s.trips.id, s.tripItems.tripId))
    .where(and(eq(s.tripItems.id, id), visibleTrip(ctx)));
  if (!row) throw new TravelError("Item not found.");
  return row;
}

export async function addTripItem(userId: string, tripId: string, input: TripItemInput) {
  const ctx = await travelCtx(userId);
  const t = await getTrip(ctx, tripId);
  if (input.kind === "plan" && input.date && (input.date < t.startDate || input.date > t.endDate)) throw new TravelError("Pick a day during the trip.", "date");
  const [i] = await db().insert(s.tripItems).values({ tripId, ...input }).returning();
  return i!;
}

export async function updateTripItem(userId: string, id: string, input: TripItemInput) {
  const ctx = await travelCtx(userId);
  const { trip } = await getItem(ctx, id);
  if (input.kind === "plan" && input.date && (input.date < trip.startDate || input.date > trip.endDate)) throw new TravelError("Pick a day during the trip.", "date");
  await db().update(s.tripItems).set(input).where(eq(s.tripItems.id, id));
}

export async function setTripItemDone(userId: string, id: string, done: boolean) {
  const ctx = await travelCtx(userId);
  await getItem(ctx, id);
  await db().update(s.tripItems).set({ done }).where(eq(s.tripItems.id, id));
}

export async function deleteTripItem(userId: string, id: string) {
  const ctx = await travelCtx(userId);
  await getItem(ctx, id);
  await db().delete(s.tripItems).where(eq(s.tripItems.id, id));
}

/** Adds the starter packing list, skipping anything already on it. */
export async function addPackingPreset(userId: string, tripId: string) {
  const ctx = await travelCtx(userId);
  await getTrip(ctx, tripId);
  const have = new Set((await db().select({ t: s.tripItems.title }).from(s.tripItems).where(and(eq(s.tripItems.tripId, tripId), eq(s.tripItems.kind, "pack")))).map((r) => r.t.toLowerCase()));
  const add = PACKING_PRESET.filter((p) => !have.has(p.title.toLowerCase()));
  if (add.length) await db().insert(s.tripItems).values(add.map((p, i) => ({ tripId, kind: "pack" as const, title: p.title, category: p.category, sortOrder: 100 + i })));
  return add.length;
}

/** An expense on the trip, recorded in the person's own Money & Budgeting under Travel. */
export async function addTripExpense(userId: string, tripId: string, input: TripExpenseInput) {
  const ctx = await travelCtx(userId);
  const t = await getTrip(ctx, tripId);
  await moneySetup(userId);
  const [found] = await db()
    .select({ id: s.moneyCategories.id })
    .from(s.moneyCategories)
    .where(and(eq(s.moneyCategories.userId, userId), eq(s.moneyCategories.kind, "expense"), sql`lower(${s.moneyCategories.name}) = 'travel'`, isNull(s.moneyCategories.archivedAt)));
  const categoryId = found?.id ?? (await createCategory(userId, { name: "Travel", kind: "expense", emoji: "✈️", color: "sky", bucket: "wants" })).id;
  return createTransaction(userId, { kind: "expense", amount: input.amount, currency: input.currency, categoryId, date: input.date, title: input.title, note: `${t.emoji} ${t.title}`, paymentMethod: input.paymentMethod }, { tripId });
}

// ---------------------------------------------------------------- overview, My Day and jobs

export async function travelOverview(userId: string, today: string) {
  // Trips first: a finished trip marks its destination visited, which the list below should show.
  const { ctx, trips } = await listTrips(userId, today);
  const { destinations } = await listDestinations(userId);
  const live = trips.filter((t) => t.phase !== "cancelled");
  const next = live.find((t) => t.phase === "ongoing") ?? live.find((t) => t.phase === "upcoming") ?? null;
  const savingsIds = destinations.map((d) => d.savingsGoalId);
  const savings = await savingsFor(savingsIds);
  return {
    ctx,
    next,
    upcoming: live.filter((t) => t.phase === "upcoming" || t.phase === "ongoing"),
    past: live.filter((t) => t.phase === "done").reverse(),
    destinations: destinations.map((d) => ({ dest: d, savings: d.savingsGoalId ? (savings.get(d.savingsGoalId) ?? null) : null })),
    counts: {
      dreams: destinations.filter((d) => d.status === "dream").length,
      visited: destinations.filter((d) => d.status === "visited").length,
      countries: new Set(destinations.filter((d) => d.status === "visited" && d.country).map((d) => d.country.toLowerCase())).size,
      trips: live.length,
    },
  };
}

/** For My Day: a trip on now or within a week, with that day's plans. */
export async function travelForDay(userId: string, date: string) {
  const ctx = await travelCtx(userId);
  const soon = DateTime.fromISO(date).plus({ days: 7 }).toISODate()!;
  const [t] = await db()
    .select()
    .from(s.trips)
    .where(and(visibleTrip(ctx), isNull(s.trips.cancelledAt), lte(s.trips.startDate, soon), gte(s.trips.endDate, date)))
    .orderBy(asc(s.trips.startDate))
    .limit(1);
  if (!t) return null;
  const items = await db().select().from(s.tripItems).where(eq(s.tripItems.tripId, t.id)).orderBy(asc(s.tripItems.time), asc(s.tripItems.sortOrder));
  return { trip: t, plans: items.filter((i) => i.kind === "plan" && i.date === date), ready: readiness(items), phase: tripPhase(t, date) };
}

/** Reminders a week and a day before a trip, and when a document expires before it's needed. */
export async function runTravelJobs(now = new Date()) {
  const rows = await db()
    .select({ trip: s.trips, tz: s.userPreferences.timezone })
    .from(s.trips)
    .innerJoin(s.userPreferences, eq(s.userPreferences.userId, s.trips.userId))
    .where(and(isNull(s.trips.cancelledAt), gte(s.trips.startDate, DateTime.fromJSDate(now).minus({ days: 1 }).toISODate()!)));
  let sent = 0;
  for (const { trip, tz } of rows) {
    const today = todayIn(tz, now);
    const days = Math.round(DateTime.fromISO(trip.startDate).diff(DateTime.fromISO(today), "days").days);
    if (days !== 7 && days !== 1) continue;
    const items = await db().select().from(s.tripItems).where(eq(s.tripItems.tripId, trip.id));
    const r = readiness(items);
    const { userIds } = await tripPeople(trip);
    const warn = items.filter((i) => i.kind === "doc" && documentWarning(i, trip));
    for (const u of userIds) {
      const left = r.total - r.done;
      sent += await notify(
        u,
        `trip:${trip.id}:${days}:${u}`,
        `${trip.emoji} ${trip.title} ${days === 1 ? "is tomorrow" : "is in a week"}`,
        warn.length ? `Check ${warn.map((w) => w.title).join(", ")}: it expires too soon.` : left ? `${left} things left to pack, book or sort out.` : "Everything is packed and ready. Have a great trip!",
        `/lifestyle/travel/trips/${trip.id}`,
      );
    }
  }
  return sent;
}

async function notify(userId: string, fireKey: string, title: string, body: string, url: string) {
  const [n] = await db().insert(s.notifications).values({ userId, fireKey, title, body, url, deliveredChannels: ["in_app"] }).onConflictDoNothing({ target: s.notifications.fireKey }).returning();
  if (!n) return 0;
  await deliverNotification(n, ["in_app", "push"]).catch(() => {});
  return 1;
}

/** The person's own destinations and trips (with their items), for the data export. */
export async function exportTravel(userId: string) {
  const [destinations, trips] = await Promise.all([db().select().from(s.travelDestinations).where(eq(s.travelDestinations.userId, userId)), db().select().from(s.trips).where(eq(s.trips.userId, userId))]);
  const [items, joined] = await Promise.all([
    trips.length ? db().select().from(s.tripItems).where(inArray(s.tripItems.tripId, trips.map((t) => t.id))) : Promise.resolve([] as s.TripItem[]),
    db().select().from(s.tripMembers).where(eq(s.tripMembers.userId, userId)),
  ]);
  return { destinations, trips, tripItems: items, joinedTrips: joined };
}

/** Trips that overlap a date range, with their dated plans (for the calendar). */
export async function tripsInRange(userId: string, from: string, to: string) {
  const ctx = await travelCtx(userId);
  const rows = await db()
    .select()
    .from(s.trips)
    .where(and(visibleTrip(ctx), isNull(s.trips.cancelledAt), lte(s.trips.startDate, to), gte(s.trips.endDate, from)))
    .orderBy(asc(s.trips.startDate));
  const plans = rows.length
    ? await db()
        .select()
        .from(s.tripItems)
        .where(and(inArray(s.tripItems.tripId, rows.map((t) => t.id)), inArray(s.tripItems.kind, ["plan", "booking"]), gte(s.tripItems.date, from), lte(s.tripItems.date, to)))
    : [];
  return rows.map((trip) => ({ trip, plans: plans.filter((p) => p.tripId === trip.id) }));
}
