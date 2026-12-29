import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { todayIn } from "@/lib/domain/periods";
import { ChoreSchema, HouseholdSchema } from "@/lib/validation/household";
import { BillSchema, MoneySettingsSchema } from "@/lib/validation/money";
import { TripSchema } from "@/lib/validation/travel";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { setChatEngineForTesting } from "@/server/ai/chat";
import * as lt from "@/server/mcp/lifestyle-tools";
import { getPreferences } from "@/server/services/account";
import { sendChatMessage } from "@/server/services/assistant-chat";
import * as hh from "@/server/services/household";
import { lifestyleCalendar, lifestyleSummary } from "@/server/services/lifestyle";
import { createBill, listTransactions, moneySetup, saveMoneySettings } from "@/server/services/money";
import { acceptSuggestion } from "@/server/services/suggestions";
import * as tv from "@/server/services/travel";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterEach(() => setChatEngineForTesting(null));
afterAll(closeDb);

const TODAY = "2027-01-15";
const tripIn = (over: Record<string, unknown> = {}) => TripSchema.parse({ title: "Zanzibar", startDate: "2027-02-07", endDate: "2027-02-13", currency: "ETB", budget: 90000, ...over });
const chore = (over: Record<string, unknown>) => ChoreSchema.parse({ title: "Dishes", startDate: TODAY, repeatUnit: "day", ...over });

describe("travel friends", () => {
  it("lets a friend join one trip by link without joining the household, and leave again", async () => {
    const a = await makeUser();
    const friend = await makeUser();
    const stranger = await makeUser();
    await hh.createHousehold(a.id, HouseholdSchema.parse({ name: "Home", size: 1, currency: "ETB" }), "A");
    const trip = await tv.createTrip(a.id, tripIn());
    const other = await tv.createTrip(a.id, tripIn({ title: "Solo" }));
    await expect(tv.tripDetail(friend.id, trip.id, TODAY)).rejects.toThrow(tv.TravelError);

    const token = await tv.createTripInvite(a.id, trip.id);
    const preview = await tv.tripInvitePreview(token);
    expect(preview).toMatchObject({ title: "Zanzibar", startDate: "2027-02-07", people: [a.name] });
    expect(await tv.acceptTripInvite(friend.id, token)).toBe(trip.id);
    // Joining twice is harmless and doesn't use up the link.
    await tv.acceptTripInvite(friend.id, token);
    const [inv] = await db().select().from(s.tripInvites).where(eq(s.tripInvites.tripId, trip.id));
    expect(inv!.uses).toBe(1);

    // The friend sees this trip only, plans it and adds their own expense; they're not in the household.
    expect((await tv.listTrips(friend.id, TODAY)).trips.map((t) => t.trip.title)).toEqual(["Zanzibar"]);
    expect(await hh.myHousehold(friend.id)).toBeNull();
    await tv.addTripItem(friend.id, trip.id, { kind: "pack", title: "Snorkel", category: "gear", date: null, time: null, location: "", cost: null, expiresOn: null, done: false, notes: "" });
    await tv.addTripExpense(friend.id, trip.id, { amount: 1200, currency: "ETB", date: TODAY, title: "Ferry", paymentMethod: null });
    const d = await tv.tripDetail(a.id, trip.id, TODAY);
    expect(d.money.spent).toBe(1200);
    expect(d.people.friends.map((f) => f.userId)).toEqual([friend.id]);
    expect(d.people.userIds.sort()).toEqual([a.id, friend.id].sort());
    expect((await tv.tripDetail(friend.id, trip.id, TODAY)).joined).toBe(true);
    await expect(tv.tripDetail(friend.id, other.id, TODAY)).rejects.toThrow(tv.TravelError);
    await expect(tv.deleteTrip(friend.id, trip.id)).rejects.toThrow("Only the person");
    await expect(tv.removeTripFriend(friend.id, trip.id, a.id)).rejects.toThrow("Only the person");
    await expect(tv.tripDetail(stranger.id, trip.id, TODAY)).rejects.toThrow(tv.TravelError);

    // Stopped links no longer work; leaving unlinks the friend's expense but keeps it in their Money.
    await tv.revokeTripInvites(a.id, trip.id);
    expect(await tv.tripInvitePreview(token)).toBeNull();
    await expect(tv.acceptTripInvite(stranger.id, token)).rejects.toThrow("expired");
    await tv.leaveTrip(friend.id, trip.id);
    expect((await tv.listTrips(friend.id, TODAY)).trips).toHaveLength(0);
    const mine = await listTransactions(friend.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.tripId).toBeNull();
    await expect(tv.leaveTrip(friend.id, trip.id)).rejects.toThrow("haven't joined");

    // The planner can remove a friend, and friends hear about the trip in reminders.
    await tv.acceptTripInvite(friend.id, await tv.createTripInvite(a.id, trip.id));
    await tv.removeTripFriend(a.id, trip.id, friend.id);
    expect((await tv.listTrips(friend.id, TODAY)).trips).toHaveLength(0);
  });

  it("reminds friends on the trip, and refuses invites to a cancelled trip", async () => {
    const a = await makeUser();
    const friend = await makeUser();
    const trip = await tv.createTrip(a.id, tripIn({ startDate: "2027-01-22", endDate: "2027-01-25" }));
    await tv.acceptTripInvite(friend.id, await tv.createTripInvite(a.id, trip.id));
    expect(await tv.runTravelJobs(new Date("2027-01-15T09:00:00Z"))).toBe(2);
    const notes = await db().select().from(s.notifications).where(eq(s.notifications.userId, friend.id));
    expect(notes[0]!.title).toMatch(/in a week/);
    await tv.setTripCancelled(a.id, trip.id, true);
    await expect(tv.createTripInvite(a.id, trip.id)).rejects.toThrow("cancelled");
  });
});

describe("chores as habits", () => {
  it("checks a habit in when its chore is done, and takes it back on undo", async () => {
    const a = await makeUser();
    await hh.createHousehold(a.id, HouseholdSchema.parse({ name: "Home", size: 1, currency: "ETB" }), "A");
    const c = await hh.createChore(a.id, chore({ title: "Make the bed", repeatUnit: "week", weekdays: [1, 3, 5], dueTime: "08:00" }));
    const h = await hh.trackChoreAsHabit(a.id, c.id, TODAY);
    expect(h).toMatchObject({ title: "Make the bed", frequency: "specific_days", daysOfWeek: [1, 3, 5], routine: "morning", choreId: c.id });
    expect((await hh.trackChoreAsHabit(a.id, c.id, TODAY)).id).toBe(h.id);
    expect((await hh.choreHabitIds(a.id)).get(c.id)).toBe(h.id);

    await hh.completeChore(a.id, c.id, TODAY);
    const checkins = () => db().select().from(s.habitCheckins).where(and(eq(s.habitCheckins.habitId, h.id), eq(s.habitCheckins.date, TODAY)));
    expect(await checkins()).toHaveLength(1);
    await hh.undoChore(a.id, c.id);
    expect(await checkins()).toHaveLength(0);
    await hh.completeChore(a.id, c.id, TODAY, { skip: true });
    expect(await checkins()).toHaveLength(0);

    const monthly = await hh.createChore(a.id, chore({ title: "Defrost", repeatUnit: "month" }));
    await expect(hh.trackChoreAsHabit(a.id, monthly.id, TODAY)).rejects.toThrow("every day or every week");
  });
});

describe("lifestyle on the calendar and in reviews", () => {
  it("puts my chores, bills and trip days on the calendar, and sums up the period", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await saveMoneySettings(a.id, MoneySettingsSchema.parse({ currency: "ETB", method: "none" }));
    await hh.createHousehold(a.id, HouseholdSchema.parse({ name: "Home", size: 2, currency: "ETB" }), "A");
    await hh.acceptInvite(b.id, await hh.createInvite(a.id), "B");
    const ctx = (await hh.myHousehold(a.id))!;
    const bMember = ctx.members.find((m) => m.userId === b.id)!;
    await hh.createChore(a.id, chore({ title: "Dishes", repeatUnit: "day" }));
    await hh.createChore(a.id, chore({ title: "Bins", repeatUnit: null, assigneeId: bMember.id }));
    await createBill(a.id, BillSchema.parse({ name: "Internet", amount: 1500, currency: "ETB", repeatUnit: "month", repeatEvery: 1, startDate: "2027-01-17" }));
    const trip = await tv.createTrip(a.id, tripIn({ startDate: "2027-01-19", endDate: "2027-01-20" }));
    await tv.addTripItem(a.id, trip.id, { kind: "plan", title: "Stone Town walk", category: "", date: "2027-01-19", time: "10:00", location: "Stone Town", cost: null, expiresOn: null, done: false, notes: "" });

    const items = await lifestyleCalendar(a.id, TODAY, "2027-01-21", TODAY);
    const by = (src: string) => items.filter((i) => i.source === src);
    expect(by("chore").map((i) => i.date)).toEqual(["2027-01-15", "2027-01-16", "2027-01-17", "2027-01-18", "2027-01-19", "2027-01-20", "2027-01-21"]);
    expect(by("chore").every((i) => i.title.includes("Dishes"))).toBe(true);
    expect(by("bill")).toMatchObject([{ date: "2027-01-17", href: "/lifestyle/money/bills" }]);
    expect(by("trip").map((i) => i.label)).toEqual(["trip · day 1 of 2", "trip · day 2 of 2"]);
    expect(by("trip_plan")).toMatchObject([{ date: "2027-01-19", time: "10:00" }]);
    // B sees the shared household's chores but not A's private bill or trip.
    const forB = await lifestyleCalendar(b.id, TODAY, "2027-01-21", TODAY);
    expect(forB.filter((i) => i.source === "bill" || i.source === "trip")).toHaveLength(0);
    expect(forB.some((i) => i.title.includes("Bins"))).toBe(true);

    await hh.completeChore(a.id, (await hh.listChores(a.id)).chores.find((c) => c.title === "Dishes")!.id, TODAY);
    await tv.addTripExpense(a.id, trip.id, { amount: 3000, currency: "ETB", date: "2027-01-19", title: "Hotel", paymentMethod: null });
    const sum = await lifestyleSummary(a.id, TODAY, "2027-01-21", TODAY);
    expect(sum.money).toMatchObject({ currency: "ETB", expense: 3000, income: 0 });
    expect(sum.household).toMatchObject({ done: 1, mine: 1 });
    expect(sum.travel).toMatchObject({ daysAway: 2, spent: 3000 });

    // Nothing is created just by looking.
    const c = await makeUser();
    expect((await lifestyleSummary(c.id, TODAY, "2027-01-21", TODAY)).empty).toBe(true);
    expect(await db().select().from(s.moneySettings).where(eq(s.moneySettings.userId, c.id))).toHaveLength(0);
  });
});

describe("lifestyle assistant", () => {
  it("proposes an expense, a chore and shopping items, and applies each only on accept", async () => {
    const a = await makeUser();
    await moneySetup(a.id);
    await hh.createHousehold(a.id, HouseholdSchema.parse({ name: "Home", size: 1, currency: "ETB" }), "Abebe");
    const prefs = await getPreferences(a.id);
    const ctx = { userId: a.id, prefs, now: new Date(`${TODAY}T09:00:00Z`) };

    const m = await lt.proposeMoney(ctx, lt.ProposeMoneyInput.parse({ amount: 250, category: "food", title: "Lunch" }), "ai");
    expect(m).toMatchObject({ status: "pending", currency: "ETB", category: "Food and groceries", date: TODAY });
    expect(await listTransactions(a.id)).toHaveLength(0);
    await acceptSuggestion(a.id, m.suggestionId, "UTC");
    expect(await listTransactions(a.id)).toMatchObject([{ amount: 250, title: "Lunch", kind: "expense" }]);
    await expect(lt.proposeMoney(ctx, lt.ProposeMoneyInput.parse({ amount: 5, date: "2027-02-01" }), "ai")).rejects.toThrow("future");

    const ch = await lt.proposeChore(ctx, lt.ProposeChoreInput.parse({ title: "Take out the trash", repeat: "week", weekdays: [1], assignee: "me" }), "rules");
    expect(ch).toMatchObject({ assignee: "Abebe", weekdays: [1] });
    await expect(lt.proposeChore(ctx, lt.ProposeChoreInput.parse({ title: "x", assignee: "Nobody" }), "rules")).rejects.toThrow("No one called");
    await acceptSuggestion(a.id, ch.suggestionId, "UTC");
    const [made] = (await hh.listChores(a.id)).chores;
    expect(made).toMatchObject({ title: "Take out the trash", repeatUnit: "week", weekdays: [1] });

    const sh = await lt.proposeShopping(ctx, lt.ProposeShoppingInput.parse({ items: [{ name: "Milk" }, { name: "Eggs", quantity: 12 }] }), "rules");
    expect(sh).toMatchObject({ list: "Shopping", newList: true });
    await acceptSuggestion(a.id, sh.suggestionId, "UTC");
    const again = await lt.proposeShopping(ctx, lt.ProposeShoppingInput.parse({ items: [{ name: "Bread" }] }), "rules");
    expect(again).toMatchObject({ list: "Shopping", newList: false });
    await acceptSuggestion(a.id, again.suggestionId, "UTC");
    const { lists } = await hh.listShoppingLists(a.id);
    expect(lists).toHaveLength(1);
    expect(lists[0]!.items.map((i) => [i.name, i.quantity])).toEqual([["Milk", 1], ["Eggs", 12], ["Bread", 1]]);

    const house = await lt.getHouseholdTool(ctx);
    expect(house).toMatchObject({ setUp: true, household: "Home" });
    const money = await lt.getMoneyTool(ctx);
    expect(money).toMatchObject({ setUp: true, currency: "ETB" });
    const someone = await makeUser();
    expect(await lt.getMoneyTool({ ...ctx, userId: someone.id })).toMatchObject({ setUp: false });
    expect(await db().select().from(s.moneySettings).where(eq(s.moneySettings.userId, someone.id))).toHaveLength(0);
  });

  it("built-in assistant understands lifestyle commands and questions", async () => {
    const a = await makeUser();
    await moneySetup(a.id);
    await hh.createHousehold(a.id, HouseholdSchema.parse({ name: "Home", size: 1, currency: "ETB" }), "Abebe");
    const prefs = await getPreferences(a.id);
    const today = todayIn(prefs.timezone);

    const spent = await sendChatMessage(a, prefs, null, "I spent 250 birr on lunch");
    expect(spent.reply.toolCalls).toEqual(["get_money_summary", "propose_expense"]);
    const [sug] = await db().select().from(s.aiSuggestions).where(eq(s.aiSuggestions.id, spent.reply.suggestionIds[0]!));
    expect(sug).toMatchObject({ kind: "lifestyle", payload: { action: "money", amount: 250, currency: "ETB", categoryName: "Food and groceries", title: "lunch", date: today } });

    const shop = await sendChatMessage(a, prefs, null, "Add milk, 6 eggs and bread to the shopping list");
    expect(shop.reply.toolCalls).toEqual(["propose_shopping_items"]);
    const [s2] = await db().select().from(s.aiSuggestions).where(eq(s.aiSuggestions.id, shop.reply.suggestionIds[0]!));
    expect((s2!.payload as { items: { name: string; quantity: number }[] }).items.map((i) => [i.name, i.quantity])).toEqual([["milk", 1], ["eggs", 6], ["bread", 1]]);

    const ch = await sendChatMessage(a, prefs, null, "Add chore Water the plants every Monday and Thursday");
    expect(ch.reply.toolCalls).toEqual(["propose_chore"]);
    const [s3] = await db().select().from(s.aiSuggestions).where(eq(s.aiSuggestions.id, ch.reply.suggestionIds[0]!));
    expect(s3!.payload).toMatchObject({ action: "chore", title: "Water the plants", repeat: "week", weekdays: [1, 4] });

    const q = await sendChatMessage(a, prefs, null, "How's my budget this month?");
    expect(q.reply.toolCalls).toEqual(["get_money_summary"]);
    expect(q.reply.suggestionIds).toEqual([]);
    const fair = await sendChatMessage(a, prefs, null, "Who should do which chores?");
    expect(fair.reply.toolCalls).toEqual(["get_household"]);
    expect(fair.reply.content).toMatch(/Split fairly/);
    const trip = await sendChatMessage(a, prefs, null, "How ready is my trip?");
    expect(trip.reply.toolCalls).toEqual(["get_travel"]);
  });

  it("handles the bigger plans: budget, savings goal, cleaning schedule, grocery list and trip", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await moneySetup(a.id);
    await hh.createHousehold(a.id, HouseholdSchema.parse({ name: "Home", size: 2, currency: "ETB" }), "Abebe");
    await hh.acceptInvite(b.id, await hh.createInvite(a.id), "Hana");
    const prefs = await getPreferences(a.id);
    const today = todayIn(prefs.timezone);
    const say = async (text: string) => {
      const r = await sendChatMessage(a, prefs, null, text);
      const id = r.reply.suggestionIds[0];
      const [row] = id ? await db().select().from(s.aiSuggestions).where(eq(s.aiSuggestions.id, id)) : [];
      return { r, row };
    };

    const budget = await say("Create a monthly budget based on my 30,000 ETB salary");
    expect(budget.r.reply.toolCalls).toEqual(["propose_budget"]);
    expect(budget.row!.payload).toMatchObject({ action: "budget", monthlyIncome: 30000, currency: "ETB", method: "50_30_20", split: { needs: 15000, wants: 9000, savings: 6000 } });
    await acceptSuggestion(a.id, budget.row!.id, "UTC");
    const [settings] = await db().select().from(s.moneySettings).where(eq(s.moneySettings.userId, a.id));
    expect(settings).toMatchObject({ monthlyIncome: 30000, method: "50_30_20" });
    expect((await db().select().from(s.moneyBudgets).where(eq(s.moneyBudgets.userId, a.id))).length).toBeGreaterThan(3);

    const ask = await say("Help me save for a new MacBook");
    expect(ask.r.reply.toolCalls).toEqual([]);
    expect(ask.r.reply.content).toMatch(/How much does new macbook cost/);
    const save = await say("Help me save 180,000 birr for a new MacBook in 6 months");
    expect(save.r.reply.toolCalls).toEqual(["propose_savings_goal"]);
    expect(save.row!.payload).toMatchObject({ action: "savings", name: "New MacBook", targetAmount: 180000, currency: "ETB", emoji: "💻", monthlyContribution: 30000 });
    await acceptSuggestion(a.id, save.row!.id, "UTC");
    expect(await db().select().from(s.savingsGoals).where(eq(s.savingsGoals.userId, a.id))).toMatchObject([{ name: "New MacBook", targetAmount: 180000 }]);

    const rota = await say("Create a weekly cleaning schedule for my house");
    expect(rota.r.reply.toolCalls).toEqual(["propose_chore_schedule"]);
    const chores = (rota.row!.payload as { chores: { title: string; assigneeName: string | null }[] }).chores;
    expect(chores.map((c) => c.title)).toContain("Clean the bathroom");
    expect(new Set(chores.map((c) => c.assigneeName))).toEqual(new Set(["Abebe", "Hana"]));
    await acceptSuggestion(a.id, rota.row!.id, "UTC");
    expect((await hh.listChores(a.id)).chores).toHaveLength(chores.length);
    // Asking again only offers chores the household doesn't have.
    expect((await say("Create a weekly cleaning schedule")).r.reply.content).toMatch(/already has all/);

    const groceries = await say("Create a grocery shopping list for the next two weeks");
    expect(groceries.r.reply.toolCalls).toEqual(["propose_grocery_list"]);
    const items = (groceries.row!.payload as { items: { name: string; quantity: number }[] }).items;
    expect(items.find((i) => i.name === "Eggs")!.quantity).toBe(16); // 4 a week × 2 people × 2 weeks
    await acceptSuggestion(a.id, groceries.row!.id, "UTC");
    expect((await hh.listShoppingLists(a.id)).lists.map((l) => l.list.name)).toContain("Groceries for 2 weeks");

    const trip = await say("Plan a five-day trip to Zanzibar");
    expect(trip.r.reply.toolCalls).toEqual(["propose_trip"]);
    const tp = trip.row!.payload as { startDate: string; endDate: string; plans: unknown[]; destinationName: string };
    expect(tp).toMatchObject({ action: "trip", destinationName: "Zanzibar", emoji: "🏝️", packing: true });
    expect(tp.startDate > today).toBe(true);
    expect(tp.plans).toHaveLength(5);
    await acceptSuggestion(a.id, trip.row!.id, "UTC");
    const { trips } = await tv.listTrips(a.id, today);
    expect(trips[0]).toMatchObject({ trip: { title: "5-day trip to Zanzibar" }, destination: { name: "Zanzibar", status: "planning" } });
    expect(trips[0]!.ready.pack.total).toBeGreaterThan(5);
  });
});
