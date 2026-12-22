import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { todayIn } from "@/lib/domain/periods";
import { HabitSchema } from "@/lib/validation/habit";
import { closeDb, db } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { connectMcp } from "@/server/mcp/client";
import { issueMcpToken } from "@/server/services/mcp-tokens";
import { getPreferences, updatePreferences } from "@/server/services/account";
import { sendChatMessage } from "@/server/services/assistant-chat";
import { createHabit, getHabit, HabitError, listHabits, logHabit, setCheckin, setHabitArchived, updateHabit } from "@/server/services/habits";
import { listNotifications, listReminders, processDueReminders } from "@/server/services/reminders";
import { acceptSuggestion } from "@/server/services/suggestions";
import { makeUser, resetDb } from "./helpers";

beforeEach(resetDb);
afterAll(closeDb);

const TODAY = "2026-12-16"; // Wednesday
const habit = (over: Record<string, unknown> = {}) => HabitSchema.parse({ title: "Read", frequency: "daily", startDate: "2026-12-10", ...over });

describe("amount and time habits", () => {
  it("adds up a day's amount and counts the day once it reaches the target", async () => {
    const u = await makeUser();
    const h = await createHabit(u.id, habit({ title: "Drink water", measure: "amount", target: "8", unit: "glasses" }));
    await logHabit(u.id, h.id, TODAY, { add: 1 }, TODAY);
    await logHabit(u.id, h.id, TODAY, { add: 2 }, TODAY);
    let [row] = await listHabits(u.id, TODAY);
    expect(row).toMatchObject({ todayValue: 3, doneToday: false, dueToday: true });
    await logHabit(u.id, h.id, TODAY, { add: 5 }, TODAY);
    await logHabit(u.id, h.id, "2026-12-15", { value: 10 }, TODAY);
    [row] = await listHabits(u.id, TODAY);
    expect(row).toMatchObject({ todayValue: 8, doneToday: true, dueToday: false, streak: { current: 2 }, sum30: 18 });
    // Taking it back below zero clears the day; done sets it to the target.
    await logHabit(u.id, h.id, TODAY, { add: -20 }, TODAY);
    expect((await getHabit(u.id, h.id, TODAY))!.entries.has(TODAY)).toBe(false);
    await setCheckin(u.id, h.id, TODAY, true, TODAY);
    expect((await getHabit(u.id, h.id, TODAY))!.entries.get(TODAY)).toBe(8);
    await expect(logHabit(u.id, h.id, "2026-12-17", { value: 1 }, TODAY)).rejects.toBeInstanceOf(HabitError);
    // A done-or-not habit takes no amount.
    const read = await createHabit(u.id, habit());
    await expect(logHabit(u.id, read.id, TODAY, { value: 3 }, TODAY)).rejects.toBeInstanceOf(HabitError);
  });

  it("guards targets, units, quit frequencies and values in the database", async () => {
    const u = await makeUser();
    const insert = (cols: string) => db().execute(sql.raw(`insert into habits (user_id, title, start_date, ${cols.split("|")[0]}) values ('${u.id}', 'x', '2026-12-01', ${cols.split("|")[1]})`));
    await expect(insert("measure|'amount'")).rejects.toThrow();
    await expect(insert("measure, target|'check', 3")).rejects.toThrow();
    await expect(insert("measure, target|'duration', 0")).rejects.toThrow();
    await expect(insert("kind, frequency|'quit', 'weekly'")).rejects.toThrow();
    await expect(insert("reminder_time|'7:30'")).rejects.toThrow();
    await insert("kind, measure, target|'quit', 'amount', 0");
    const h = await createHabit(u.id, habit({ measure: "duration", target: "20" }));
    await expect(db().insert(s.habitCheckins).values({ userId: u.id, habitId: h.id, date: TODAY, value: -1 })).rejects.toThrow();
  });

  it("needs consent to change how a habit with history is tracked", async () => {
    const u = await makeUser();
    const h = await createHabit(u.id, habit());
    await setCheckin(u.id, h.id, "2026-12-15", true, TODAY);
    const asAmount = habit({ measure: "amount", target: "20", unit: "pages" });
    await expect(updateHabit(u.id, h.id, asAmount)).rejects.toMatchObject({ field: "resetLogs" });
    // Other edits keep the history.
    await updateHabit(u.id, h.id, habit({ title: "Read more" }));
    expect((await getHabit(u.id, h.id, TODAY))!.entries.size).toBe(1);
    await updateHabit(u.id, h.id, asAmount, { resetLogs: true });
    const got = await getHabit(u.id, h.id, TODAY);
    expect(got!.habit).toMatchObject({ measure: "amount", target: 20, unit: "pages" });
    expect(got!.entries.size).toBe(0);
  });
});

describe("habits to quit", () => {
  it("counts clean days and logs slips", async () => {
    const u = await makeUser();
    const h = await createHabit(u.id, habit({ title: "Late-night snacks", kind: "quit" }));
    let [row] = await listHabits(u.id, TODAY);
    // Clean since the 10th, today included.
    expect(row).toMatchObject({ doneToday: true, dueToday: false, slippedToday: false, streak: { current: 7 } });
    await setCheckin(u.id, h.id, "2026-12-13", false, TODAY);
    await setCheckin(u.id, h.id, TODAY, false, TODAY);
    [row] = await listHabits(u.id, TODAY);
    expect(row).toMatchObject({ doneToday: false, dueToday: false, slippedToday: true, streak: { current: 0, longest: 3 } });
    expect(row!.last7.at(-1)!.state).toBe("missed");
    // Clearing the slip restores the run.
    await setCheckin(u.id, h.id, TODAY, true, TODAY);
    [row] = await listHabits(u.id, TODAY);
    expect(row!.streak.current).toBe(3);
  });

  it("judges a daily limit by the day's total", async () => {
    const u = await makeUser();
    const h = await createHabit(u.id, habit({ title: "Coffee", kind: "quit", measure: "amount", target: "2", unit: "coffees" }));
    await logHabit(u.id, h.id, TODAY, { add: 2 }, TODAY);
    let [row] = await listHabits(u.id, TODAY);
    expect(row).toMatchObject({ doneToday: true, todayValue: 2 });
    await logHabit(u.id, h.id, TODAY, { add: 1 }, TODAY);
    [row] = await listHabits(u.id, TODAY);
    expect(row).toMatchObject({ doneToday: false, slippedToday: true, todayValue: 3 });
    await expect(setCheckin(u.id, h.id, TODAY, false, TODAY)).rejects.toBeInstanceOf(HabitError);
  });
});

describe("habit reminders", () => {
  async function setup(tz = "UTC") {
    const u = await makeUser(tz);
    await db().update(s.reminders).set({ active: false }).where(eq(s.reminders.userId, u.id));
    return u;
  }
  const habitReminders = (userId: string) => db().select().from(s.reminders).where(and(eq(s.reminders.userId, userId), eq(s.reminders.kind, "habit")));

  it("follows the habit's time, days and archive state", async () => {
    const u = await setup("Europe/Berlin");
    const now = new Date("2026-12-16T05:00:00Z");
    const h = await createHabit(u.id, habit({ reminderTime: "07:30", frequency: "specific_days", daysOfWeek: ["1", "3"] }), now);
    let [r] = await habitReminders(u.id);
    expect(r).toMatchObject({ habitId: h.id, title: "Habit: Read", url: `/habits/${h.id}`, nextFireAt: new Date("2026-12-16T06:30:00Z") });
    await updateHabit(u.id, h.id, habit({ reminderTime: "20:00", frequency: "specific_days", daysOfWeek: ["1"] }), { now });
    [r] = await habitReminders(u.id);
    expect(r!.nextFireAt).toEqual(new Date("2026-12-21T19:00:00Z"));
    await setHabitArchived(u.id, h.id, true, now);
    [r] = await habitReminders(u.id);
    expect(r!.nextFireAt).toBeNull();
    await setHabitArchived(u.id, h.id, false, now);
    await updateHabit(u.id, h.id, habit({ reminderTime: "" }), { now });
    expect(await habitReminders(u.id)).toHaveLength(0);
    // Two habits can each have their own reminder next to the built-in ones.
    await createHabit(u.id, habit({ title: "A", reminderTime: "08:00" }), now);
    await createHabit(u.id, habit({ title: "B", reminderTime: "09:00" }), now);
    expect(await habitReminders(u.id)).toHaveLength(2);
    expect((await listReminders(u.id)).filter((x) => x.habit).map((x) => x.habit!.title).sort()).toEqual(["A", "B"]);
  });

  it("stays quiet on days the habit is already done and says how far along an amount is", async () => {
    const u = await setup();
    const fire = new Date("2026-12-16T07:30:00Z");
    const read = await createHabit(u.id, habit({ reminderTime: "07:30" }), new Date("2026-12-16T06:00:00Z"));
    const water = await createHabit(u.id, habit({ title: "Water", measure: "amount", target: "8", unit: "glasses", reminderTime: "07:30" }), new Date("2026-12-16T06:00:00Z"));
    await setCheckin(u.id, read.id, TODAY, true, TODAY);
    await logHabit(u.id, water.id, TODAY, { value: 3 }, TODAY);
    const fired = await processDueReminders({ now: fire, userId: u.id });
    expect(fired.map((n) => n.title)).toEqual(["Habit: Water"]);
    expect(fired[0]!.body).toBe("3 of 8 glasses so far today.");
    // Both move on to tomorrow either way.
    const rows = await habitReminders(u.id);
    expect(rows.map((r) => r.nextFireAt)).toEqual([new Date("2026-12-17T07:30:00Z"), new Date("2026-12-17T07:30:00Z")]);
    expect(await listNotifications(u.id)).toHaveLength(1);
  });

  it("moves with the person's time zone", async () => {
    const u = await setup();
    await createHabit(u.id, habit({ reminderTime: "07:30", startDate: "2020-01-01" }));
    const prefs = await getPreferences(u.id);
    const { id: _id, userId: _u, onboarded: _o, createdAt: _c, updatedAt: _up, ...rest } = prefs as typeof prefs & Record<string, unknown>;
    await updatePreferences(u.id, { ...(rest as any), timezone: "Asia/Tokyo" });
    const [r] = await habitReminders(u.id);
    // 07:30 in Tokyo is 22:30 UTC the day before.
    expect(r!.nextFireAt!.toISOString().slice(11, 16)).toBe("22:30");
  });

  it("refuses a reminder that points at another user's habit", async () => {
    const a = await setup();
    const b = await setup();
    const h = await createHabit(a.id, habit());
    await expect(db().insert(s.reminders).values({ userId: b.id, kind: "habit", habitId: h.id, title: "x" })).rejects.toThrow();
  });
});

describe("assistant and MCP", () => {
  async function setup() {
    const u = await makeUser();
    const prefs = await getPreferences(u.id);
    const mcp = await connectMcp((await issueMcpToken(u.id, "test", ["goalflow.read", "goalflow.propose"])).token);
    return { u, prefs, mcp };
  }
  const parse = (r: { structuredContent?: unknown }) => r.structuredContent as Record<string, any>;

  it("lists habit types and proposes totals and slips", async () => {
    const { u, prefs, mcp } = await setup();
    const today = todayIn(prefs.timezone);
    const water = await createHabit(u.id, habit({ title: "Water", measure: "amount", target: "8", unit: "glasses", startDate: "2026-01-01" }));
    const snacks = await createHabit(u.id, habit({ title: "Snacks", kind: "quit", startDate: "2026-01-01" }));
    await logHabit(u.id, water.id, today, { value: 2 }, today);
    const list = parse(await mcp.callTool({ name: "list_habits", arguments: {} }));
    expect(list.habits.find((x: any) => x.title === "Water")).toMatchObject({ kind: "build", measure: "amount", unit: "glasses", dailyTarget: 8, todayTotal: 2 });
    expect(list.habits.find((x: any) => x.title === "Snacks")).toMatchObject({ kind: "quit", measure: "check", slippedToday: false, doneToday: true });

    const total = parse(await mcp.callTool({ name: "propose_habit_checkin", arguments: { habitId: water.id, value: 5 } }));
    await acceptSuggestion(u.id, total.suggestionId, "UTC");
    expect((await getHabit(u.id, water.id, today))!.entries.get(today)).toBe(5);
    expect(parse(await mcp.callTool({ name: "propose_habit_checkin", arguments: { habitId: water.id, value: 5 } })).status).toBe("nothing_to_change");

    const slip = parse(await mcp.callTool({ name: "propose_habit_checkin", arguments: { habitId: snacks.id, done: false } }));
    expect(slip.status).not.toBe("nothing_to_change");
    await acceptSuggestion(u.id, slip.suggestionId, "UTC");
    expect((await listHabits(u.id, today)).find((h) => h.habit.id === snacks.id)!.slippedToday).toBe(true);
    const bad = await mcp.callTool({ name: "propose_habit_checkin", arguments: { habitId: snacks.id, value: 2 } });
    expect(bad.isError).toBe(true);
    await mcp.close();
  });

  it("the built-in assistant logs amounts and slips from plain sentences", async () => {
    const u = await makeUser();
    const prefs = await getPreferences(u.id);
    const today = todayIn(prefs.timezone);
    const water = await createHabit(u.id, habit({ title: "Drink water", measure: "amount", target: "8", unit: "glasses", startDate: "2026-01-01" }));
    await createHabit(u.id, habit({ title: "Meditate", measure: "duration", target: "15", startDate: "2026-01-01" }));
    await createHabit(u.id, habit({ title: "Smoking", kind: "quit", startDate: "2026-01-01" }));
    await logHabit(u.id, water.id, today, { value: 2 }, today);

    const drank = await sendChatMessage(u, prefs, null, "I drank 3 glasses of water");
    expect(drank.reply.toolCalls).toEqual(["list_habits", "propose_habit_checkin"]);
    expect(drank.reply.content).toMatch(/Log 5 glasses for “Drink water” today/);
    const sat = await sendChatMessage(u, prefs, drank.conversationId, "Meditated 20 min");
    expect(sat.reply.content).toMatch(/Log 20 min for “Meditate”/);
    const slipped = await sendChatMessage(u, prefs, drank.conversationId, "I slipped on smoking today");
    expect(slipped.reply.content).toMatch(/Log a slip for “Smoking”/);
    expect(slipped.reply.suggestionIds).toHaveLength(1);
    // A plan with a number is still a task, not a habit log.
    const task = await sendChatMessage(u, prefs, drank.conversationId, "Tomorrow read chapter 3 at 9am");
    expect(task.reply.toolCalls).toEqual(["propose_tasks"]);
  });
});
