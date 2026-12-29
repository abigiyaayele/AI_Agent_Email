import { describe, expect, it } from "vitest";
import { documentWarning, monthlyToSave, readiness, tripCountdown, tripDates, tripLength, tripMoney, tripPhase } from "@/lib/domain/travel";
import { DestinationSchema, TripItemSchema, TripSchema } from "@/lib/validation/travel";

const trip = { startDate: "2027-02-07", endDate: "2027-02-13" };

describe("travel", () => {
  it("knows where a trip stands and counts down to it", () => {
    expect(tripPhase(trip, "2027-01-01")).toBe("upcoming");
    expect(tripPhase(trip, "2027-02-07")).toBe("ongoing");
    expect(tripPhase(trip, "2027-02-14")).toBe("done");
    expect(tripPhase({ ...trip, cancelledAt: new Date() }, "2027-01-01")).toBe("cancelled");
    expect(tripCountdown(trip, "2027-01-28")).toBe("In 10 days");
    expect(tripCountdown(trip, "2027-02-06")).toBe("Tomorrow");
    expect(tripCountdown(trip, "2027-02-08")).toBe("Day 2 of 7");
    expect(tripCountdown(trip, "2027-02-16")).toBe("Ended 3 days ago");
    expect(tripLength(trip)).toEqual({ days: 7, nights: 6 });
    expect(tripLength({ startDate: "2027-02-07", endDate: "2027-02-07" })).toEqual({ days: 1, nights: 0 });
    expect(tripDates({ startDate: "2027-02-27", endDate: "2027-03-02" })).toEqual(["2027-02-27", "2027-02-28", "2027-03-01", "2027-03-02"]);
  });

  it("counts readiness from packing, documents and bookings, not plans", () => {
    const r = readiness([
      { kind: "pack", done: true, cost: null },
      { kind: "pack", done: false, cost: null },
      { kind: "doc", done: true, cost: null },
      { kind: "booking", done: false, cost: 100 },
      { kind: "plan", done: false, cost: 50 },
    ]);
    expect(r).toMatchObject({ done: 2, total: 4, pct: 50, pack: { done: 1, total: 2 }, booking: { done: 0, total: 1 } });
    expect(readiness([]).pct).toBe(0);
  });

  it("weighs spending against the budget and planned costs", () => {
    const items = [
      { kind: "booking", done: true, cost: 600 },
      { kind: "plan", done: false, cost: 150 },
      { kind: "pack", done: false, cost: 999 },
    ];
    expect(tripMoney(1000, items, 500)).toMatchObject({ planned: 750, spent: 500, left: 500, state: "ok", pct: 50 });
    expect(tripMoney(1000, items, 850).state).toBe("near");
    expect(tripMoney(1000, items, 1200)).toMatchObject({ state: "over", left: -200, pct: 100 });
    expect(tripMoney(null, items, 10)).toMatchObject({ state: "none", left: null });
  });

  it("warns about documents that run out too soon, with six months for passports", () => {
    expect(documentWarning({ category: "visa", expiresOn: "2027-02-10" }, trip)).toBe("expired");
    expect(documentWarning({ category: "passport", expiresOn: "2027-06-01" }, trip)).toBe("soon");
    expect(documentWarning({ category: "visa", expiresOn: "2027-06-01" }, trip)).toBeNull();
    expect(documentWarning({ category: "passport", expiresOn: "2028-01-01" }, trip)).toBeNull();
    expect(documentWarning({ category: "passport", expiresOn: null }, trip)).toBeNull();
  });

  it("works out a monthly savings amount", () => {
    expect(monthlyToSave(90000, 30000, "2027-01-01", "2027-07-01")).toBe(10000);
    expect(monthlyToSave(1000, 2000, "2027-01-01", "2027-07-01")).toBe(0);
    expect(monthlyToSave(1000, 0, "2027-01-01", "2027-01-05")).toBe(1000);
  });

  it("reads travel forms", () => {
    expect(TripSchema.safeParse({ title: "x", startDate: "2027-02-07", endDate: "2027-02-01" }).success).toBe(false);
    expect(TripSchema.parse({ title: "x", startDate: "2027-02-07", endDate: "2027-02-08", shared: "on", budget: "" })).toMatchObject({ shared: true, budget: null, travelers: 1 });
    expect(DestinationSchema.safeParse({ name: "Lamu", imageUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(DestinationSchema.safeParse({ name: "Lamu", imageUrl: "http://example.com/a.jpg" }).success).toBe(false);
    expect(DestinationSchema.parse({ name: "Lamu", imageUrl: "https://example.com/a.jpg" }).imageUrl).toBe("https://example.com/a.jpg");
    expect(TripItemSchema.parse({ kind: "doc", title: "Passport", category: "passport", expiresOn: "2030-01-01" }).expiresOn).toBe("2030-01-01");
    expect(TripItemSchema.safeParse({ kind: "doc", title: "Passport", category: "rocket" }).success).toBe(false);
  });
});
