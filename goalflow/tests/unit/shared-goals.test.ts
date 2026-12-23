import { describe, expect, it } from "vitest";
import { can, canAssign, canManageTask, canRemove, completionPct, daysLeft, initials, inviteState, jointState, levelForRange, repeatRule, weekOf } from "@/lib/domain/shared-goals";
import { EmailList, TogetherGoalSchema } from "@/lib/validation/shared-goal";

describe("roles", () => {
  it("matches the permission table in the plan", () => {
    expect(can("member", "view")).toBe(true);
    expect(can("member", "record_progress")).toBe(true);
    expect(can("member", "edit_settings")).toBe(false);
    expect(can("member", "invite")).toBe(false);
    expect(can("admin", "invite")).toBe(true);
    expect(can("admin", "change_roles")).toBe(false);
    expect(can("admin", "delete")).toBe(false);
    expect(can("owner", "transfer")).toBe(true);
    expect(can(null, "view")).toBe(false);
  });

  it("lets owners remove anyone but themselves and admins only members", () => {
    expect(canRemove("owner", "admin")).toBe(true);
    expect(canRemove("owner", "owner")).toBe(false);
    expect(canRemove("admin", "member")).toBe(true);
    expect(canRemove("admin", "admin")).toBe(false);
    expect(canRemove("member", "member")).toBe(false);
  });
});

describe("dates", () => {
  it("picks the goal level from the length of the goal", () => {
    expect(levelForRange("2026-01-01", "2026-01-07")).toBe("week");
    expect(levelForRange("2026-01-01", "2026-01-31")).toBe("month");
    expect(levelForRange("2026-01-01", "2026-03-31")).toBe("quarter");
    expect(levelForRange("2026-01-01", "2026-06-30")).toBe("half");
    expect(levelForRange("2026-01-01", "2026-12-31")).toBe("year");
  });

  it("counts days left", () => {
    expect(daysLeft("2026-12-31", "2026-12-21")).toBe(10);
    expect(daysLeft("2026-12-01", "2026-12-21")).toBe(-20);
  });
});

describe("invitations", () => {
  const base = { status: "pending" as const, expiresAt: new Date("2026-12-30T00:00:00Z"), uses: 0, maxUses: 1 };
  const now = new Date("2026-12-22T00:00:00Z");
  it("explains why an invitation can't be used", () => {
    expect(inviteState(base, now)).toBe("valid");
    expect(inviteState({ ...base, expiresAt: now }, now)).toBe("expired");
    expect(inviteState({ ...base, uses: 1 }, now)).toBe("used_up");
    expect(inviteState({ ...base, status: "revoked" }, now)).toBe("revoked");
    expect(inviteState({ ...base, status: "accepted", uses: 1 }, now)).toBe("accepted");
  });

  it("parses email lists typed in one box", () => {
    expect(EmailList.parse("A@x.com, b@y.com\nb@y.com; c@z.com")).toEqual(["a@x.com", "b@y.com", "c@z.com"]);
    expect(EmailList.safeParse("not-an-email").success).toBe(false);
  });

  it("keeps couples goals to one invitee and personal goals to none", () => {
    const g = { title: "G", category: "finances", startDate: "2026-01-01", targetDate: "2026-12-31", metricType: "milestones" };
    expect(TogetherGoalSchema.safeParse({ ...g, kind: "couple", invites: "a@x.com,b@x.com" }).success).toBe(false);
    expect(TogetherGoalSchema.safeParse({ ...g, kind: "couple", invites: "a@x.com" }).success).toBe(true);
    expect(TogetherGoalSchema.safeParse({ ...g, kind: "personal", invites: "a@x.com" }).success).toBe(false);
    expect(TogetherGoalSchema.safeParse({ ...g, kind: "shared", metricType: "numeric", targetValue: "" }).success).toBe(false);
  });
});

it("makes initials", () => {
  expect(initials("Abigiya Ayele")).toBe("AA");
  expect(initials("kido")).toBe("KI");
  expect(initials("", "sam@example.com")).toBe("SA");
});

describe("shared tasks", () => {
  it("lets owners and admins assign, and both partners in a couple goal", () => {
    expect(canAssign("owner", "shared")).toBe(true);
    expect(canAssign("admin", "shared")).toBe(true);
    expect(canAssign("member", "shared")).toBe(false);
    expect(canAssign("member", "couple")).toBe(true);
    expect(canAssign(null, "couple")).toBe(false);
  });

  it("lets the doer, the assigner, or an owner or admin manage a task", () => {
    const t = { userId: "doer", assignedBy: "boss" };
    expect(canManageTask({ userId: "doer", role: "member", kind: "shared" }, t)).toBe(true);
    expect(canManageTask({ userId: "boss", role: "member", kind: "shared" }, t)).toBe(true);
    expect(canManageTask({ userId: "other", role: "member", kind: "shared" }, t)).toBe(false);
    expect(canManageTask({ userId: "other", role: "admin", kind: "shared" }, t)).toBe(true);
    expect(canManageTask({ userId: "other", role: null, kind: "shared" }, t)).toBe(false);
  });

  it("works out when a joint task is complete", () => {
    const parts = [
      { userId: "a", done: true },
      { userId: "b", done: false },
    ];
    expect(jointState("all", parts)).toEqual({ done: 1, total: 2, complete: false });
    expect(jointState("any", parts)).toEqual({ done: 1, total: 2, complete: true });
    expect(jointState("any", [])).toMatchObject({ complete: false });
  });

  it("turns repeat choices into rules", () => {
    expect(repeatRule("none", [], "2027-03-01")).toBeNull();
    expect(repeatRule("daily", [], "2027-03-01")).toEqual({ freq: "daily", byWeekday: null });
    expect(repeatRule("weekdays", [], "2027-03-01")).toEqual({ freq: "weekly", byWeekday: [1, 2, 3, 4, 5] });
    expect(repeatRule("weekly", [5, 3, 3], "2027-03-01")).toEqual({ freq: "weekly", byWeekday: [3, 5] });
    // No days picked: the weekday of the first day (2027-03-03 is a Wednesday).
    expect(repeatRule("weekly", [], "2027-03-03")).toEqual({ freq: "weekly", byWeekday: [3] });
  });

  it("lists the week around a date for either week start", () => {
    expect(weekOf("2027-03-03", 1)).toEqual(["2027-03-01", "2027-03-02", "2027-03-03", "2027-03-04", "2027-03-05", "2027-03-06", "2027-03-07"]);
    expect(weekOf("2027-03-03", 7)[0]).toBe("2027-02-28");
    expect(weekOf("2027-02-28", 7)[0]).toBe("2027-02-28");
    expect(completionPct(1, 3)).toBe(33);
    expect(completionPct(0, 0)).toBeNull();
  });
});
