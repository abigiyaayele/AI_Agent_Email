import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { HouseholdSchema } from "@/lib/validation/household";
import { MoneySettingsSchema } from "@/lib/validation/money";
import { DestinationSchema, TripItemSchema, TripSchema } from "@/lib/validation/travel";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { exportUserData } from "@/server/services/account";
import * as hh from "@/server/services/household";
import { listCategories, listSavingsGoals, listTransactions, saveMoneySettings } from "@/server/services/money";
import * as tv from "@/server/services/travel";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const TODAY = "2027-01-15";
const tripIn = (over: Record<string, unknown> = {}) => TripSchema.parse({ title: "Zanzibar", startDate: "2027-02-07", endDate: "2027-02-13", currency: "ETB", budget: 90000, ...over });
const item = (over: Record<string, unknown>) => TripItemSchema.parse(over);

describe("travel", () => {
  it("keeps trips private unless shared with the household, and only the owner deletes", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const stranger = await makeUser();
    await hh.createHousehold(a.id, HouseholdSchema.parse({ name: "Home", size: 2, currency: "ETB" }), "A");
    await hh.acceptInvite(b.id, await hh.createInvite(a.id), "B");

    const priv = await tv.createTrip(a.id, tripIn({ title: "Solo" }));
    const shared = await tv.createTrip(a.id, tripIn({ title: "Together", shared: "on" }));
    expect((await tv.listTrips(b.id, TODAY)).trips.map((t) => t.trip.title)).toEqual(["Together"]);
    expect((await tv.listTrips(stranger.id, TODAY)).trips).toHaveLength(0);
    await expect(tv.tripDetail(b.id, priv.id, TODAY)).rejects.toThrow(tv.TravelError);
    await expect(tv.addTripItem(stranger.id, shared.id, item({ kind: "pack", title: "x" }))).rejects.toThrow(tv.TravelError);

    // B can plan the shared trip but not unshare or delete it.
    await tv.addTripItem(b.id, shared.id, item({ kind: "plan", title: "Snorkelling", date: "2027-02-10" }));
    await tv.updateTrip(b.id, shared.id, tripIn({ title: "Together!", shared: false }));
    const [row] = await db().select().from(s.trips).where(eq(s.trips.id, shared.id));
    expect(row).toMatchObject({ title: "Together!", householdId: (await hh.myHousehold(a.id))!.household.id });
    await expect(tv.deleteTrip(b.id, shared.id)).rejects.toThrow("Only the person");
    await expect(tv.addTripItem(a.id, shared.id, item({ kind: "plan", title: "Too late", date: "2027-03-01" }))).rejects.toThrow("during the trip");

    // Leaving the household takes the shared trip away from B.
    await hh.leaveHousehold(b.id);
    expect((await tv.listTrips(b.id, TODAY)).trips).toHaveLength(0);
  });

  it("records trip expenses in Money under Travel and adds up everyone's, converted", async () => {
    const a = await makeUser();
    await saveMoneySettings(a.id, MoneySettingsSchema.parse({ currency: "ETB", method: "none", rates: { USD: 150 } }));
    const t = await tv.createTrip(a.id, tripIn({ budget: 10000 }));
    await tv.addTripItem(a.id, t.id, item({ kind: "booking", title: "Hotel", cost: 6000 }));
    await tv.addTripExpense(a.id, t.id, { amount: 6000, currency: "ETB", date: TODAY, title: "Hotel", paymentMethod: null });
    await tv.addTripExpense(a.id, t.id, { amount: 20, currency: "USD", date: TODAY, title: "Taxi", paymentMethod: null });
    await tv.addTripExpense(a.id, t.id, { amount: 5, currency: "EUR", date: TODAY, title: "Coffee", paymentMethod: null });

    const d = await tv.tripDetail(a.id, t.id, TODAY);
    expect(d.money).toMatchObject({ budget: 10000, planned: 6000, spent: 9000, state: "near" });
    expect(d.unconverted).toEqual({ EUR: 5 });
    expect(d.expenses).toHaveLength(3);
    const travelCat = (await listCategories(a.id)).find((c) => c.name === "Travel")!;
    const txns = await listTransactions(a.id, { from: TODAY, to: TODAY });
    expect(txns.every((x) => x.categoryId === travelCat.id && x.tripId === t.id)).toBe(true);
    expect((await listCategories(a.id)).filter((c) => c.name === "Travel")).toHaveLength(1);
  });

  it("plans from a dream destination, saves for it, and marks it visited after the trip", async () => {
    const a = await makeUser();
    const d = await tv.createDestination(a.id, DestinationSchema.parse({ name: "Lalibela", country: "Ethiopia", estimatedCost: 25000 }));
    const g = await tv.startSavingFor(a.id, { kind: "destination", id: d.id }, { amount: 25000, byDate: "2027-07-01" }, TODAY);
    expect(g).toMatchObject({ name: "Trip to Lalibela", targetAmount: 25000, monthlyContribution: 4167 }); // 5.5 months, rounded up to 6
    await expect(tv.startSavingFor(a.id, { kind: "destination", id: d.id }, { amount: 1, byDate: null }, TODAY)).rejects.toThrow("already");
    expect((await listSavingsGoals(a.id)).map((x) => x.name)).toEqual(["Trip to Lalibela"]);

    const t = await tv.createTrip(a.id, tripIn({ destinationId: d.id, startDate: "2027-01-02", endDate: "2027-01-05" }), { packing: true });
    let [dest] = await db().select().from(s.travelDestinations).where(eq(s.travelDestinations.id, d.id));
    expect(dest!.status).toBe("planning");
    expect(await tv.addPackingPreset(a.id, t.id)).toBe(0);
    const o = await tv.travelOverview(a.id, TODAY);
    [dest] = await db().select().from(s.travelDestinations).where(eq(s.travelDestinations.id, d.id));
    expect(dest).toMatchObject({ status: "visited", visitedOn: "2027-01-05" });
    expect(o.counts).toMatchObject({ visited: 1, countries: 1 });
    expect(o.past.map((x) => x.trip.id)).toEqual([t.id]);
  });

  it("reminds a week and a day before, once, warns about passports, and exports the person's trips", async () => {
    const a = await makeUser();
    const now = new Date("2027-01-31T09:00:00Z");
    const t = await tv.createTrip(a.id, tripIn({ startDate: "2027-02-07", endDate: "2027-02-13" }));
    await tv.addTripItem(a.id, t.id, item({ kind: "doc", title: "Passport", category: "passport", expiresOn: "2027-05-01" }));
    expect(await tv.runTravelJobs(now)).toBe(1);
    expect(await tv.runTravelJobs(now)).toBe(0);
    const [n] = await db().select().from(s.notifications).where(eq(s.notifications.userId, a.id));
    expect(n!.title).toContain("is in a week");
    expect(n!.body).toContain("Passport");
    expect(await tv.runTravelJobs(new Date("2027-02-03T09:00:00Z"))).toBe(0);

    const day = await tv.travelForDay(a.id, "2027-02-01");
    expect(day?.trip.id).toBe(t.id);
    const exported = (await exportUserData(a.id)) as { travel: { trips: unknown[]; tripItems: unknown[] } };
    expect(exported.travel.trips).toHaveLength(1);
    expect(exported.travel.tripItems).toHaveLength(1);
  });
});
