import { describe, expect, it } from "vitest";
import { parseTaskText, splitTasks } from "@/lib/domain/nl-task";

// 2026-12-21 is a Monday.
const today = "2026-12-21";

describe("parseTaskText", () => {
  it("parses the blueprint example into three tasks sharing one date", () => {
    const out = parseTaskText("Tomorrow I need to study NestJS for two hours, read 20 pages, and go to the gym at 6 PM", today);
    expect(out).toEqual([
      { title: "Study NestJS", date: "2026-12-22", time: null, estimatedMinutes: 120, priority: "medium" },
      { title: "Read 20 pages", date: "2026-12-22", time: null, estimatedMinutes: null, priority: "medium" },
      { title: "Go to the gym", date: "2026-12-22", time: "18:00", estimatedMinutes: null, priority: "medium" },
    ]);
  });

  it("reads times, durations and priorities", () => {
    expect(parseTaskText("urgent: call the bank at 9:30am for 15 min", today)[0]).toEqual({
      title: "Call the bank",
      date: today,
      time: "09:30",
      estimatedMinutes: 15,
      priority: "critical",
    });
    expect(parseTaskText("Write report for an hour and a half on Friday, low priority", today)[0]).toMatchObject({
      title: "Write report",
      date: "2026-12-25",
      estimatedMinutes: 90,
    });
  });

  it("handles weekdays, month days and relative days", () => {
    expect(parseTaskText("Dentist on monday at 3", today)[0]).toMatchObject({ date: "2026-12-28", time: "15:00" });
    expect(parseTaskText("Pay rent Jan 3rd", today)[0]).toMatchObject({ title: "Pay rent", date: "2027-01-03" });
    expect(parseTaskText("Renew passport in 3 days", today)[0]).toMatchObject({ date: "2026-12-24" });
    expect(parseTaskText("Plan trip next week", today)[0]).toMatchObject({ date: "2026-12-28" });
    expect(parseTaskText("Invalid 31 February", today)[0]?.date).toBeNull();
  });

  it("does not take counts for times", () => {
    expect(parseTaskText("Read 20 pages at home", today)[0]).toMatchObject({ title: "Read 20 pages at home", time: null, date: null });
  });

  it("drops empty parts", () => {
    expect(parseTaskText(" , ; ", today)).toEqual([]);
    expect(splitTasks("a; b\nc")).toEqual(["a", "b", "c"]);
  });
});
