import { and, eq, gte, inArray, isNotNull, isNull, lt, lte } from "drizzle-orm";
import { byCategory, formatMoney, round2, toBase, totals } from "@/lib/domain/money";
import { eachDate } from "@/lib/domain/periods";
import { db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { choreOccurrences, householdIdOf, myHousehold } from "./household";
import { billDueDates } from "./money";
import { tripsInRange } from "./travel";

/**
 * Lifestyle items for the calendar: the person's own and unassigned chores, bills due, trip days
 * and dated trip plans and bookings. Read-only: each links to the page where it's managed.
 */
export type LifestyleCalItem = {
  id: string;
  title: string;
  date: string;
  /** Local "HH:MM", or null for an all-day item. */
  time: string | null;
  minutes: number | null;
  label: string;
  href: string;
  tone: "sky" | "teal" | "indigo" | "coral";
  source: "chore" | "bill" | "trip" | "trip_plan";
};

export async function lifestyleCalendar(userId: string, from: string, to: string, today: string): Promise<LifestyleCalItem[]> {
  const [hh, chores, bills, trips] = await Promise.all([
    myHousehold(userId),
    db()
      .select()
      .from(s.chores)
      .where(and(eq(s.chores.householdId, householdIdOf(userId)), isNull(s.chores.archivedAt))),
    billDueDates(userId, from, to, today),
    tripsInRange(userId, from, to),
  ]);
  const out: LifestyleCalItem[] = [];

  if (hh) {
    for (const { chore: c, date } of choreOccurrences(chores, from, to)) {
      // Other people's chores would crowd the calendar; the Chores page shows the whole household.
      if (c.assigneeId && c.assigneeId !== hh.me.id) continue;
      out.push({
        id: `chore:${c.id}:${date}`,
        title: `🧹 ${c.title}`,
        date,
        time: c.dueTime,
        minutes: c.estimatedMinutes ?? 30,
        label: `${c.dueTime ? `by ${c.dueTime}` : "chore"}${c.assigneeId ? "" : " · anyone"}${date < today ? " · overdue" : ""}`,
        href: "/lifestyle/household/chores",
        tone: "sky",
        source: "chore",
      });
    }
  }

  for (const { bill: b, date, overdue } of bills) {
    out.push({
      id: `bill:${b.id}:${date}`,
      title: `${b.emoji} ${b.name}`,
      date,
      time: null,
      minutes: null,
      label: `${formatMoney(b.amount, b.currency)} due${overdue ? " · overdue" : ""}`,
      href: "/lifestyle/money/bills",
      tone: "coral",
      source: "bill",
    });
  }

  for (const { trip: t, plans } of trips) {
    const days = eachDate(t.startDate > from ? t.startDate : from, t.endDate < to ? t.endDate : to);
    const total = eachDate(t.startDate, t.endDate).length;
    for (const d of days) {
      const n = eachDate(t.startDate, d).length;
      out.push({
        id: `trip:${t.id}:${d}`,
        title: `${t.emoji} ${t.title}`,
        date: d,
        time: null,
        minutes: null,
        label: `trip · day ${n} of ${total}`,
        href: `/lifestyle/travel/trips/${t.id}`,
        tone: "indigo",
        source: "trip",
      });
    }
    for (const p of plans) {
      out.push({
        id: `plan:${p.id}`,
        title: `${p.kind === "booking" ? "🎫" : "📍"} ${p.title}`,
        date: p.date!,
        time: p.time,
        minutes: p.time ? 60 : null,
        label: [p.time, p.location].filter(Boolean).join(" · ") || t.title,
        href: `/lifestyle/travel/trips/${t.id}`,
        tone: "indigo",
        source: "trip_plan",
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? ""));
}

/**
 * Lifestyle progress for a date range, for Analytics and period reviews: money in and out,
 * household chores done, and travel. Each part is null when the person doesn't use it, and
 * nothing here creates data (no Money set-up is started just by looking).
 */
export async function lifestyleSummary(userId: string, from: string, to: string, today: string) {
  // Everything at once: what each part needs is found by user or by household subquery.
  const hid = householdIdOf(userId);
  const [[settings], hh, txns, cats, logs, overdue, trips] = await Promise.all([
    db().select().from(s.moneySettings).where(eq(s.moneySettings.userId, userId)),
    myHousehold(userId),
    db()
      .select()
      .from(s.moneyTransactions)
      .where(and(eq(s.moneyTransactions.userId, userId), gte(s.moneyTransactions.date, from), lte(s.moneyTransactions.date, to))),
    db().select().from(s.moneyCategories).where(eq(s.moneyCategories.userId, userId)),
    db()
      .select()
      .from(s.choreLogs)
      .where(and(eq(s.choreLogs.householdId, hid), gte(s.choreLogs.doneOn, from), lte(s.choreLogs.doneOn, to))),
    db()
      .select({ id: s.chores.id })
      .from(s.chores)
      .where(and(eq(s.chores.householdId, hid), isNull(s.chores.archivedAt), isNotNull(s.chores.nextDue), lt(s.chores.nextDue, today))),
    tripsInRange(userId, from, to),
  ]);

  let money: {
    currency: string;
    income: number;
    expense: number;
    net: number;
    savingsRate: number | null;
    saved: number;
    top: { name: string; emoji: string; total: number }[];
    count: number;
  } | null = null;
  if (settings) {
    if (txns.length) {
      const t = totals(txns, settings.currency, settings.rates);
      const byId = new Map(cats.map((c) => [c.id, c]));
      const saved = round2(txns.filter((x) => x.savingsGoalId && x.kind === "expense").reduce((n, x) => n + (toBase(x.amount, x.currency, settings.currency, settings.rates) ?? 0), 0));
      money = {
        currency: settings.currency,
        ...t,
        saved,
        savingsRate: t.income > 0 ? Math.round(((t.net + saved) / t.income) * 100) : null,
        top: byCategory(txns, settings.currency, settings.rates)
          .slice(0, 3)
          .map((r) => {
            const c = r.categoryId ? byId.get(r.categoryId) : null;
            return { name: c?.name ?? "Uncategorised", emoji: c?.emoji ?? "•", total: r.total };
          }),
        count: txns.length,
      };
    }
  }

  let household: { name: string; done: number; skipped: number; mine: number; minutes: number; /** Chores overdue right now (only when the range reaches today). */ overdue: number | null; people: { name: string; color: string; done: number }[] } | null = null;
  if (hh) {
    const done = logs.filter((l) => !l.skipped);
    household = {
      name: hh.household.name,
      done: done.length,
      skipped: logs.length - done.length,
      mine: done.filter((l) => l.doneBy === hh.me.id).length,
      minutes: done.reduce((n, l) => n + (l.minutes ?? 0), 0),
      overdue: to >= today ? overdue.length : null,
      people: hh.members.map((m) => ({ name: m.name, color: m.color, done: done.filter((l) => l.doneBy === m.id).length })).filter((p) => p.done > 0),
    };
  }

  const tripIds = trips.map((t) => t.trip.id);
  const tripSpend =
    settings && tripIds.length
      ? await db()
          .select()
          .from(s.moneyTransactions)
          .where(and(eq(s.moneyTransactions.userId, userId), inArray(s.moneyTransactions.tripId, tripIds), eq(s.moneyTransactions.kind, "expense")))
      : [];
  const travel = trips.length
    ? {
        trips: trips.map((t) => ({ id: t.trip.id, title: t.trip.title, emoji: t.trip.emoji, startDate: t.trip.startDate, endDate: t.trip.endDate })),
        daysAway: new Set(trips.flatMap((t) => eachDate(t.trip.startDate > from ? t.trip.startDate : from, t.trip.endDate < to ? t.trip.endDate : to))).size,
        spent: settings ? round2(tripSpend.reduce((n, x) => n + (toBase(x.amount, x.currency, settings.currency, settings.rates) ?? 0), 0)) : 0,
        currency: settings?.currency ?? "ETB",
      }
    : null;

  return { money, household, travel, empty: !money && !household && !travel };
}
