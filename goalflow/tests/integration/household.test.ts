import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ChoreSchema, HouseholdSchema, InventorySchema, ShoppingItemSchema, ShoppingListSchema } from "@/lib/validation/household";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { exportUserData } from "@/server/services/account";
import * as hh from "@/server/services/household";
import { listTransactions } from "@/server/services/money";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const TODAY = "2027-01-15";
const home = (over: Record<string, unknown> = {}) => HouseholdSchema.parse({ name: "Our flat", size: 2, currency: "ETB", ...over });
const chore = (over: Record<string, unknown>) => ChoreSchema.parse({ title: "Dishes", startDate: TODAY, repeatUnit: "day", ...over });
const listIn = (over: Record<string, unknown> = {}) => ShoppingListSchema.parse({ name: "Market", shopOn: TODAY, ...over });
const itemIn = (over: Record<string, unknown>) => ShoppingItemSchema.parse({ name: "Tomatoes", ...over });

async function couple() {
  const a = await makeUser();
  const b = await makeUser();
  await hh.createHousehold(a.id, home(), "Abi");
  await hh.acceptInvite(b.id, await hh.createInvite(a.id), "Kido");
  return { a, b };
}

describe("household", () => {
  it("shares one household by invite, keeps outsiders out, and limits invites", async () => {
    const { a, b } = await couple();
    const stranger = await makeUser();
    const ctxA = (await hh.myHousehold(a.id))!;
    const ctxB = (await hh.myHousehold(b.id))!;
    expect(ctxB.household.id).toBe(ctxA.household.id);
    expect(ctxB.members.map((m) => m.name).sort()).toEqual(["Abi", "Kido"]);
    expect(new Set(ctxB.members.map((m) => m.color)).size).toBe(2);

    const c = await hh.createChore(b.id, chore({}));
    expect((await hh.listChores(a.id)).chores.map((x) => x.id)).toEqual([c.id]);
    expect(await hh.myHousehold(stranger.id)).toBeNull();
    await expect(hh.listChores(stranger.id)).rejects.toThrow(hh.HouseholdError);
    await hh.createHousehold(stranger.id, home({ name: "Elsewhere" }), "Stranger");
    await expect(hh.completeChore(stranger.id, c.id, TODAY)).rejects.toThrow("Chore not found");
    await expect(hh.createChore(stranger.id, chore({ assigneeId: ctxA.me.id }))).rejects.toThrow(hh.HouseholdError);

    // Someone already in a household can't join another; a revoked link stops working.
    const token = await hh.createInvite(a.id);
    await expect(hh.acceptInvite(stranger.id, token, "S")).rejects.toThrow("already in a household");
    await hh.revokeInvites(a.id);
    expect(await hh.invitePreview(token)).toBeNull();
    // A link works five times at most.
    const t2 = await hh.createInvite(a.id);
    for (let i = 0; i < 3; i++) await hh.acceptInvite((await makeUser()).id, t2, `P${i}`);
    expect((await hh.invitePreview(t2))?.name).toBe("Our flat");
    await hh.acceptInvite((await makeUser()).id, t2, "P3");
    await hh.acceptInvite((await makeUser()).id, t2, "P4");
    await expect(hh.acceptInvite((await makeUser()).id, t2, "P5")).rejects.toThrow(hh.HouseholdError);
  });

  it("completes repeating chores on to their next date, skips, undoes and logs who did them", async () => {
    const { a, b } = await couple();
    const weekly = await hh.createChore(a.id, chore({ title: "Laundry", repeatUnit: "week", weekdays: [6], startDate: "2027-01-01" }));
    expect(weekly.nextDue).toBe("2027-01-02");
    // Two weeks late: done once, then on to the next Saturday after today, not another past date.
    const r = await hh.completeChore(b.id, weekly.id, TODAY);
    expect(r.nextDue).toBe("2027-01-16");
    await hh.completeChore(a.id, weekly.id, TODAY, { skip: true });
    let [row] = await db().select().from(s.chores).where(eq(s.chores.id, weekly.id));
    expect(row!.nextDue).toBe("2027-01-23");
    await hh.undoChore(a.id, weekly.id);
    [row] = await db().select().from(s.chores).where(eq(s.chores.id, weekly.id));
    expect(row!.nextDue).toBe("2027-01-16");
    const logs = await db().select().from(s.choreLogs).where(eq(s.choreLogs.choreId, weekly.id));
    expect(logs).toHaveLength(1);
    expect(logs[0]!.doneBy).toBe((await hh.myHousehold(b.id))!.me.id);

    const once = await hh.createChore(a.id, chore({ title: "Fix tap", repeatUnit: "" }));
    expect((await hh.completeChore(a.id, once.id, TODAY)).nextDue).toBeNull();
    await expect(hh.completeChore(a.id, once.id, TODAY)).rejects.toThrow("already done");

    // My Day shows what's due by the day, mine first.
    const ctxB = (await hh.myHousehold(b.id))!;
    await hh.createChore(a.id, chore({ title: "Abi's", assigneeId: (await hh.myHousehold(a.id))!.me.id }));
    await hh.createChore(a.id, chore({ title: "Kido's", assigneeId: ctxB.me.id }));
    const due = (await hh.choresDueBy(b.id, TODAY))!.chores.map((c) => c.title);
    expect(due[0]).toBe("Kido's");
    expect(due).toContain("Abi's");
    expect(due).not.toContain("Laundry");
  });

  it("shares chores out fairly between people", async () => {
    const { a } = await couple();
    await hh.createChores(a.id, [chore({ title: "Dishes", estimatedMinutes: 20 }), chore({ title: "Laundry", repeatUnit: "week", estimatedMinutes: 60 }), chore({ title: "Bathroom", repeatUnit: "week", estimatedMinutes: 40 })]);
    const out = await hh.splitChoresFairly(a.id);
    expect(out).toHaveLength(2);
    const { chores } = await hh.listChores(a.id);
    expect(new Set(chores.map((c) => c.assigneeId)).size).toBe(2);
    expect(chores.find((c) => c.title === "Laundry")!.assigneeId).toBe(chores.find((c) => c.title === "Bathroom")!.assigneeId);
  });

  it("finishes a list once: tops up inventory, records one expense and alerts on the budget", async () => {
    const { a, b } = await couple();
    await hh.updateHousehold(a.id, home({ budgetGroceries: 200 }));
    const oil = await hh.createInventory(a.id, InventorySchema.parse({ name: "Cooking oil", quantity: 0, minQuantity: 1, unit: "l" }));
    const l = await hh.createShoppingList(b.id, listIn(), [itemIn({ name: "cooking OIL", quantity: 2, estimatedPrice: 150 }), itemIn({ name: "Tomatoes", category: "produce", estimatedPrice: 80 }), itemIn({ name: "Bread", estimatedPrice: 40 })]);
    const items = await db().select().from(s.shoppingItems).where(eq(s.shoppingItems.listId, l.id));
    for (const i of items.filter((x) => x.name !== "Bread")) await hh.setPurchased(b.id, i.id, true, TODAY, i.name === "Tomatoes" ? 100 : null);

    const [r1, r2] = await Promise.allSettled([hh.completeList(b.id, l.id, TODAY, { record: true }), hh.completeList(b.id, l.id, TODAY, { record: true })]);
    expect([r1.status, r2.status].sort()).toEqual(["fulfilled", "rejected"]);
    const done = (r1.status === "fulfilled" ? r1.value : (r2 as PromiseFulfilledResult<Awaited<ReturnType<typeof hh.completeList>>>).value)!;
    expect(done.totals.actual).toBe(250);

    const txns = await listTransactions(b.id, { from: "2027-01-01", to: "2027-01-31" });
    expect(txns.map((t) => [t.amount, t.kind])).toEqual([[250, "expense"]]);
    expect(await listTransactions(a.id, { from: "2027-01-01", to: "2027-01-31" })).toHaveLength(0);
    const [inv] = await db().select().from(s.inventoryItems).where(eq(s.inventoryItems.id, oil.id));
    expect(inv).toMatchObject({ quantity: 2, lastPurchased: TODAY });

    const alerts = await db().select().from(s.notifications).where(eq(s.notifications.title, "🏠 Groceries is over budget"));
    expect(alerts.map((n) => n.userId).sort()).toEqual([a.id, b.id].sort());

    // Reopen and finish again: no second expense.
    await hh.reopenList(a.id, l.id);
    await hh.completeList(a.id, l.id, TODAY, { record: true });
    expect(await listTransactions(a.id, { from: "2027-01-01", to: "2027-01-31" })).toHaveLength(0);

    const spend = await hh.householdSpending(a.id, TODAY);
    expect(spend.monthByArea.groceries).toBe(250);
  });

  it("makes lists from a repeating template once per date, and restocks low items", async () => {
    const { a } = await couple();
    const t = await hh.createShoppingList(a.id, listIn({ name: "Weekly", isTemplate: true, repeatUnit: "week", weekdays: [6], startDate: "2027-01-01" }), [itemIn({ name: "Milk", estimatedPrice: 70 })]);
    expect(t.nextRun).toBe("2027-01-02");
    const { household } = (await hh.myHousehold(a.id))!;
    await Promise.all([hh.generateDueLists(household.id, "2027-01-18"), hh.generateDueLists(household.id, "2027-01-18")]);
    let lists = (await hh.listShoppingLists(a.id)).lists.filter((l) => !l.list.isTemplate);
    // Only the latest missed date, not a pile of old copies.
    expect(lists.map((l) => [l.list.shopOn, l.items.map((i) => i.name)])).toEqual([["2027-01-16", ["Milk"]]]);
    await hh.generateDueLists(household.id, "2027-01-18");
    expect((await hh.listShoppingLists(a.id)).lists.filter((l) => !l.list.isTemplate)).toHaveLength(1);

    await hh.createInventory(a.id, InventorySchema.parse({ name: "Rice", quantity: 1, minQuantity: 2, unit: "kg", estimatedCost: 90 }));
    await hh.createInventory(a.id, InventorySchema.parse({ name: "Milk", quantity: 0, minQuantity: 1 }));
    await hh.createInventory(a.id, InventorySchema.parse({ name: "Salt", quantity: 5, minQuantity: 1 }));
    const r = await hh.restockToList(a.id, "low", TODAY);
    expect(r.added).toBe(1); // Milk is already on the open list.
    lists = (await hh.listShoppingLists(a.id)).lists.filter((l) => !l.list.isTemplate);
    expect(lists[0]!.items.map((i) => [i.name, i.quantity]).sort()).toEqual([["Milk", 1], ["Rice", 3]]);
  });

  it("hands the household over when the owner leaves, deletes it when the last one does, and exports it", async () => {
    const { a, b } = await couple();
    await hh.createChore(a.id, chore({}));
    const exported = (await exportUserData(b.id)) as { household: { chores: unknown[]; members: unknown[] } | null };
    expect(exported.household?.chores).toHaveLength(1);
    expect(JSON.stringify(exported)).not.toContain("token_hash");
    await hh.leaveHousehold(a.id);
    expect(await hh.myHousehold(a.id)).toBeNull();
    const ctx = (await hh.myHousehold(b.id))!;
    expect(ctx.me.role).toBe("owner");
    expect(ctx.household.ownerId).toBe(b.id);
    await hh.leaveHousehold(b.id);
    expect(await db().select().from(s.households)).toHaveLength(0);
  });

  it("reminds people about today's chores and low stock once", async () => {
    const { a, b } = await couple();
    const ctx = (await hh.myHousehold(a.id))!;
    const today = new Date().toISOString().slice(0, 10);
    await hh.createChore(a.id, chore({ startDate: today, remind: true, assigneeId: ctx.members.find((m) => m.userId === b.id)!.id }));
    await hh.createInventory(a.id, InventorySchema.parse({ name: "Soap", quantity: 0, minQuantity: 1 }));
    const first = await hh.runHouseholdJobs(new Date());
    expect(first).toBe(3); // the chore for Kido, soap for both
    expect(await hh.runHouseholdJobs(new Date())).toBe(0);
  });
});
