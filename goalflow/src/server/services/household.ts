import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { cache } from "react";
import { HABIT_COLORS, HOUSEHOLD_AREA_LABEL, type Currency, type HouseholdArea } from "@/lib/constants";
import { fairSplit, listTotals, mainArea, replenishDate, spendByArea, stockState, timesPerWeek } from "@/lib/domain/household";
import { formatMoney, monthStart, round2 } from "@/lib/domain/money";
import { todayIn } from "@/lib/domain/periods";
import { firstDateFrom, nextDate, repeatDates, type Repeat } from "@/lib/domain/repeat";
import type { ChoreInput, HouseholdInput, InventoryInput, ShoppingItemInput, ShoppingListInput } from "@/lib/validation/household";
import { db, type Executor } from "@/server/db/client";
import * as s from "@/server/db/schema";
import { deliverNotification } from "@/server/notifications/deliver";
import { audit } from "./audit";
import { createHabit, logHabit } from "./habits";
import { createTransaction, moneySetup } from "./money";

export class HouseholdError extends Error {
  constructor(
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// ---------------------------------------------------------------- access

export type HouseholdCtx = { household: s.Household; me: s.HouseholdMember; members: s.HouseholdMember[] };

/**
 * The person's household (they're in at most one), with everyone in it, or null. One query:
 * every active member of the household the person is an active member of.
 */
async function loadHousehold(userId: string, ex: Executor): Promise<HouseholdCtx | null> {
  const rows = await ex
    .select({ h: s.households, m: s.householdMembers })
    .from(s.householdMembers)
    .innerJoin(s.households, eq(s.households.id, s.householdMembers.householdId))
    .where(
      and(
        eq(s.householdMembers.active, true),
        eq(s.householdMembers.householdId, householdIdOf(userId)),
      ),
    )
    .orderBy(asc(s.householdMembers.joinedAt));
  const me = rows.find((r) => r.m.userId === userId);
  if (!me) return null;
  return { household: me.h, me: me.m, members: rows.map((r) => r.m) };
}

/** Pages ask for the household from several places while rendering; look it up once per request. */
const householdThisRequest = cache((userId: string) => loadHousehold(userId, db()));

export async function myHousehold(userId: string, ex?: Executor): Promise<HouseholdCtx | null> {
  return ex ? loadHousehold(userId, ex) : householdThisRequest(userId);
}

/**
 * The id of the person's household as a subquery, so a query can filter by household without
 * waiting for `myHousehold` first. Null (matching nothing) when they have none.
 */
export function householdIdOf(userId: string) {
  return sql<string | null>`(select hm.household_id from household_members hm where hm.user_id = ${userId} and hm.active limit 1)`;
}

/** Every read and write goes through this: no household, no access. */
export async function requireHousehold(userId: string, ex?: Executor) {
  const ctx = await myHousehold(userId, ex);
  if (!ctx) throw new HouseholdError("Set up your household first.");
  return ctx;
}

function assertMember(ctx: HouseholdCtx, memberId: string | null) {
  if (memberId && !ctx.members.some((m) => m.id === memberId)) throw new HouseholdError("That person isn't in your household.", "assigneeId");
}

// ---------------------------------------------------------------- household and members

export async function createHousehold(userId: string, input: HouseholdInput, name: string) {
  if (await myHousehold(userId)) throw new HouseholdError("You're already in a household.");
  return db().transaction(async (tx) => {
    const [h] = await tx.insert(s.households).values({ ownerId: userId, ...input }).returning();
    await tx.insert(s.householdMembers).values({ householdId: h!.id, userId, name: name || "Me", role: "owner", color: "teal" });
    await audit(tx, userId, "household", h!.id, "created", { name: h!.name });
    return h!;
  });
}

export async function updateHousehold(userId: string, input: HouseholdInput) {
  const ctx = await requireHousehold(userId);
  await db().update(s.households).set(input).where(eq(s.households.id, ctx.household.id));
}

/** Someone chores can be given to who doesn't sign in (a child, a helper). */
export async function addPerson(userId: string, input: { name: string; color: s.HouseholdMember["color"] }) {
  const ctx = await requireHousehold(userId);
  if (ctx.members.length >= 20) throw new HouseholdError("A household can have up to 20 people.");
  const [m] = await db().insert(s.householdMembers).values({ householdId: ctx.household.id, ...input }).returning();
  return m!;
}

export async function updatePerson(userId: string, memberId: string, input: { name: string; color: s.HouseholdMember["color"] }) {
  const ctx = await requireHousehold(userId);
  assertMember(ctx, memberId);
  await db().update(s.householdMembers).set(input).where(eq(s.householdMembers.id, memberId));
}

/** Owners can take anyone else out; anyone can take out people without an account. */
export async function removePerson(userId: string, memberId: string) {
  const ctx = await requireHousehold(userId);
  const m = ctx.members.find((x) => x.id === memberId);
  if (!m) throw new HouseholdError("That person isn't in your household.");
  if (m.role === "owner") throw new HouseholdError("The owner can't be removed.");
  if (m.userId && ctx.me.role !== "owner" && m.id !== ctx.me.id) throw new HouseholdError("Only the owner can remove someone with an account.");
  await db().update(s.householdMembers).set({ active: false }).where(eq(s.householdMembers.id, memberId));
  await db().update(s.chores).set({ assigneeId: null }).where(eq(s.chores.assigneeId, memberId));
}

/** Leave the household. The owner hands it to the longest-standing member, or deletes it when alone. */
export async function leaveHousehold(userId: string) {
  const ctx = await requireHousehold(userId);
  await db().transaction(async (tx) => {
    if (ctx.me.role === "owner") {
      const heir = ctx.members.find((m) => m.userId && m.id !== ctx.me.id);
      if (!heir) {
        await tx.delete(s.households).where(eq(s.households.id, ctx.household.id));
        return;
      }
      await tx.update(s.householdMembers).set({ role: "owner" }).where(eq(s.householdMembers.id, heir.id));
      await tx.update(s.households).set({ ownerId: heir.userId! }).where(eq(s.households.id, ctx.household.id));
    }
    await tx.update(s.householdMembers).set({ active: false, role: "member" }).where(eq(s.householdMembers.id, ctx.me.id));
    await tx.update(s.chores).set({ assigneeId: null }).where(eq(s.chores.assigneeId, ctx.me.id));
  });
}

// ---------------------------------------------------------------- invitations

/** A link anyone signed in can use to join, up to 5 times within 7 days. Returns the raw token once. */
export async function createInvite(userId: string, now = new Date()) {
  const ctx = await requireHousehold(userId);
  const token = randomBytes(24).toString("base64url");
  await db()
    .insert(s.householdInvites)
    .values({ householdId: ctx.household.id, createdBy: userId, tokenHash: hashToken(token), expiresAt: new Date(now.getTime() + 7 * 86400_000) });
  return token;
}

export async function revokeInvites(userId: string) {
  const ctx = await requireHousehold(userId);
  await db().update(s.householdInvites).set({ revokedAt: new Date() }).where(and(eq(s.householdInvites.householdId, ctx.household.id), isNull(s.householdInvites.revokedAt)));
}

async function findInvite(ex: Executor, token: string, now: Date) {
  const [inv] = await ex.select().from(s.householdInvites).where(eq(s.householdInvites.tokenHash, hashToken(token)));
  if (!inv || inv.revokedAt || inv.expiresAt < now || inv.uses >= inv.maxUses) return null;
  return inv;
}

/** What the join page shows: the household's name and who's in it. Null for a bad or used-up link. */
export async function invitePreview(token: string, now = new Date()) {
  const inv = await findInvite(db(), token, now);
  if (!inv) return null;
  const [h] = await db().select().from(s.households).where(eq(s.households.id, inv.householdId));
  const people = await db()
    .select({ name: s.householdMembers.name })
    .from(s.householdMembers)
    .where(and(eq(s.householdMembers.householdId, inv.householdId), eq(s.householdMembers.active, true)));
  return h ? { name: h.name, people: people.map((p) => p.name) } : null;
}

export async function acceptInvite(userId: string, token: string, name: string, now = new Date()) {
  return db().transaction(async (tx) => {
    const inv = await findInvite(tx, token, now);
    if (!inv) throw new HouseholdError("This invitation has expired or been used up. Ask for a new link.");
    const mine = await myHousehold(userId, tx);
    if (mine?.household.id === inv.householdId) return mine.household;
    if (mine) throw new HouseholdError("You're already in a household. Leave it first to join this one.");
    const [used] = await tx
      .update(s.householdInvites)
      .set({ uses: sql`${s.householdInvites.uses} + 1` })
      .where(and(eq(s.householdInvites.id, inv.id), sql`${s.householdInvites.uses} < ${s.householdInvites.maxUses}`))
      .returning();
    if (!used) throw new HouseholdError("This invitation has been used up. Ask for a new link.");
    const taken = await tx.select({ c: s.householdMembers.color }).from(s.householdMembers).where(and(eq(s.householdMembers.householdId, inv.householdId), eq(s.householdMembers.active, true)));
    const color = HABIT_COLORS.find((c) => !taken.some((t) => t.c === c)) ?? "pink";
    await tx.insert(s.householdMembers).values({ householdId: inv.householdId, userId, name: name || "Member", color });
    const [h] = await tx.select().from(s.households).where(eq(s.households.id, inv.householdId));
    await audit(tx, userId, "household", h!.id, "joined", {});
    return h!;
  });
}

// ---------------------------------------------------------------- chores

export function choreRepeat(c: Pick<s.Chore, "repeatUnit" | "repeatEvery" | "weekdays" | "monthDay" | "startDate" | "endDate">): Repeat | null {
  return c.repeatUnit ? { unit: c.repeatUnit, every: c.repeatEvery, weekdays: c.weekdays, monthDay: c.monthDay, start: c.startDate, end: c.endDate } : null;
}

function choreValues(input: ChoreInput) {
  return {
    ...input,
    weekdays: input.repeatUnit === "week" && input.weekdays.length ? input.weekdays : null,
    monthDay: input.repeatUnit === "month" ? input.monthDay : null,
    endDate: input.repeatUnit ? input.endDate : null,
  };
}

export async function listChores(userId: string, opts: { archived?: boolean } = {}) {
  const ctx = await requireHousehold(userId);
  const rows = await db()
    .select()
    .from(s.chores)
    .where(and(eq(s.chores.householdId, ctx.household.id), opts.archived ? isNotNull(s.chores.archivedAt) : isNull(s.chores.archivedAt)))
    .orderBy(sql`${s.chores.nextDue} asc nulls last`, asc(s.chores.dueTime), asc(s.chores.title));
  return { ctx, chores: rows };
}

export async function createChore(userId: string, input: ChoreInput) {
  const ctx = await requireHousehold(userId);
  assertMember(ctx, input.assigneeId);
  const v = choreValues(input);
  const rule = choreRepeat(v);
  const nextDue = rule ? firstDateFrom(rule, v.startDate) : v.startDate;
  const [c] = await db().insert(s.chores).values({ householdId: ctx.household.id, createdBy: userId, ...v, nextDue }).returning();
  return c!;
}

/** Many chores at once (presets or an assistant's plan), in one transaction. */
export async function createChores(userId: string, inputs: ChoreInput[]) {
  const ctx = await requireHousehold(userId);
  for (const i of inputs) assertMember(ctx, i.assigneeId);
  return db().transaction(async (tx) => {
    const out: s.Chore[] = [];
    for (const input of inputs) {
      const v = choreValues(input);
      const rule = choreRepeat(v);
      const [c] = await tx.insert(s.chores).values({ householdId: ctx.household.id, createdBy: userId, ...v, nextDue: rule ? firstDateFrom(rule, v.startDate) : v.startDate }).returning();
      out.push(c!);
    }
    return out;
  });
}

async function getChore(ctx: HouseholdCtx, id: string, ex: Executor = db()) {
  const [c] = await ex.select().from(s.chores).where(and(eq(s.chores.id, id), eq(s.chores.householdId, ctx.household.id)));
  if (!c) throw new HouseholdError("Chore not found.");
  return c;
}

export async function updateChore(userId: string, id: string, input: ChoreInput) {
  const ctx = await requireHousehold(userId);
  assertMember(ctx, input.assigneeId);
  const c = await getChore(ctx, id);
  const v = choreValues(input);
  const rule = choreRepeat(v);
  // Keep its place: the first due date after the last time it was done, or from the start.
  const [last] = await db().select({ d: sql<string>`max(${s.choreLogs.dueDate})` }).from(s.choreLogs).where(eq(s.choreLogs.choreId, id));
  let nextDue: string | null;
  if (rule) nextDue = last?.d && last.d >= v.startDate ? nextDate(rule, last.d) : firstDateFrom(rule, v.startDate);
  else nextDue = c.nextDue === null && last?.d ? null : v.startDate;
  await db().update(s.chores).set({ ...v, nextDue }).where(eq(s.chores.id, id));
}

/** Change only who does it (drag a chore to a person, or the fair split). */
export async function assignChore(userId: string, id: string, memberId: string | null) {
  const ctx = await requireHousehold(userId);
  assertMember(ctx, memberId);
  await getChore(ctx, id);
  await db().update(s.chores).set({ assigneeId: memberId }).where(eq(s.chores.id, id));
}

/**
 * Tick off a chore for its current due date (or skip it) and move it on to the next one.
 * A one-off chore is finished. Idempotent per due date.
 */
export async function completeChore(userId: string, id: string, today: string, opts: { skip?: boolean } = {}) {
  const ctx = await requireHousehold(userId);
  return db().transaction(async (tx) => {
    const [c] = await tx.select().from(s.chores).where(and(eq(s.chores.id, id), eq(s.chores.householdId, ctx.household.id))).for("update");
    if (!c) throw new HouseholdError("Chore not found.");
    if (!c.nextDue) throw new HouseholdError("This chore is already done.");
    await tx
      .insert(s.choreLogs)
      .values({ choreId: c.id, householdId: c.householdId, dueDate: c.nextDue, doneOn: today, doneBy: ctx.me.id, skipped: Boolean(opts.skip), minutes: opts.skip ? null : c.estimatedMinutes })
      .onConflictDoNothing();
    const rule = choreRepeat(c);
    // A repeating chore that was late moves to its next date after today, not to another past date.
    let next = rule ? nextDate(rule, c.nextDue) : null;
    while (rule && next && next < today) next = nextDate(rule, next);
    await tx.update(s.chores).set({ nextDue: next }).where(eq(s.chores.id, c.id));
    // Doing a chore you track as a habit checks the habit in for today.
    if (!opts.skip) {
      const linked = await tx.select().from(s.habits).where(and(eq(s.habits.userId, userId), eq(s.habits.choreId, c.id), isNull(s.habits.archivedAt)));
      for (const h of linked) if (h.startDate <= today && h.kind === "build") await logHabit(userId, h.id, today, { done: true }, today, tx);
    }
    return { chore: c, nextDue: next };
  });
}

/**
 * Track a repeating chore as one of the person's own habits, so it builds a streak. Ticking the
 * chore off checks the habit in. Daily and weekly chores map onto habit schedules; others can't.
 */
export async function trackChoreAsHabit(userId: string, id: string, today: string) {
  const ctx = await requireHousehold(userId);
  const c = await getChore(ctx, id);
  const [have] = await db().select().from(s.habits).where(and(eq(s.habits.userId, userId), eq(s.habits.choreId, c.id), isNull(s.habits.archivedAt)));
  if (have) return have;
  if (!c.repeatUnit || (c.repeatUnit !== "day" && c.repeatUnit !== "week") || c.repeatEvery !== 1) throw new HouseholdError("Only chores that repeat every day or every week can be tracked as habits.");
  const days = c.repeatUnit === "week" ? (c.weekdays?.length ? c.weekdays : [DateTime.fromISO(c.startDate).weekday]) : [];
  const h = await createHabit(userId, {
    title: c.title,
    description: "Tracked from a household chore. Ticking the chore off checks this in.",
    kind: "build",
    emoji: "🧹",
    color: "sky",
    routine: c.dueTime && c.dueTime < "12:00" ? "morning" : c.dueTime && c.dueTime >= "17:00" ? "evening" : "anytime",
    measure: "check",
    target: null,
    unit: "",
    frequency: c.repeatUnit === "day" ? "daily" : days.length === 7 ? "daily" : "specific_days",
    daysOfWeek: c.repeatUnit === "day" ? [1, 2, 3, 4, 5, 6, 7] : days,
    timesPerWeek: 3,
    startDate: today,
    goalId: null,
    reminderTime: null,
  });
  await db().update(s.habits).set({ choreId: c.id }).where(eq(s.habits.id, h.id));
  return { ...h, choreId: c.id };
}

/** The chores the person already tracks as habits (chore id → habit id). */
export async function choreHabitIds(userId: string) {
  const rows = await db().select({ chore: s.habits.choreId, habit: s.habits.id }).from(s.habits).where(and(eq(s.habits.userId, userId), isNotNull(s.habits.choreId), isNull(s.habits.archivedAt)));
  return new Map(rows.map((r) => [r.chore!, r.habit]));
}

/** Undo the latest tick: removes the log and puts the chore back on that date. */
export async function undoChore(userId: string, id: string) {
  const ctx = await requireHousehold(userId);
  await db().transaction(async (tx) => {
    const c = await getChore(ctx, id, tx);
    const [log] = await tx.select().from(s.choreLogs).where(eq(s.choreLogs.choreId, c.id)).orderBy(desc(s.choreLogs.dueDate)).limit(1);
    if (!log) throw new HouseholdError("Nothing to undo.");
    await tx.delete(s.choreLogs).where(eq(s.choreLogs.id, log.id));
    await tx.update(s.chores).set({ nextDue: log.dueDate }).where(eq(s.chores.id, c.id));
    // Take back the habit check-in the tick made.
    if (log.doneBy === ctx.me.id && !log.skipped) {
      const linked = await tx.select({ id: s.habits.id }).from(s.habits).where(and(eq(s.habits.userId, userId), eq(s.habits.choreId, c.id)));
      if (linked.length) await tx.delete(s.habitCheckins).where(and(inArray(s.habitCheckins.habitId, linked.map((h) => h.id)), eq(s.habitCheckins.date, log.doneOn)));
    }
  });
}

export async function setChoreArchived(userId: string, id: string, archived: boolean) {
  const ctx = await requireHousehold(userId);
  await getChore(ctx, id);
  await db().update(s.chores).set({ archivedAt: archived ? new Date() : null }).where(eq(s.chores.id, id));
}

export async function deleteChore(userId: string, id: string) {
  const ctx = await requireHousehold(userId);
  await getChore(ctx, id);
  await db().delete(s.chores).where(eq(s.chores.id, id));
}

/**
 * Every due date of the household's chores in a range (the week view and calendar). Dates already
 * done are left out; an overdue chore shows once, on its due date.
 */
export function choreOccurrences(list: s.Chore[], from: string, to: string) {
  const out: { chore: s.Chore; date: string }[] = [];
  for (const c of list) {
    if (!c.nextDue) continue;
    const rule = choreRepeat(c);
    const dates = rule ? repeatDates(rule, c.nextDue > from ? c.nextDue : from, to, 100).filter((d) => d >= c.nextDue!) : c.nextDue >= from && c.nextDue <= to ? [c.nextDue] : [];
    for (const d of dates) out.push({ chore: c, date: d });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.chore.dueTime ?? "99").localeCompare(b.chore.dueTime ?? "99"));
}

/** The household's chores due on or before `date` for My Day (everyone's, with mine first). */
export async function choresDueBy(userId: string, date: string) {
  const ctx = await myHousehold(userId);
  if (!ctx) return null;
  const rows = await db()
    .select()
    .from(s.chores)
    .where(and(eq(s.chores.householdId, ctx.household.id), isNull(s.chores.archivedAt), isNotNull(s.chores.nextDue), lte(s.chores.nextDue, date)))
    .orderBy(asc(s.chores.nextDue), asc(s.chores.dueTime));
  const mine = (c: s.Chore) => (c.assigneeId === ctx.me.id ? 0 : c.assigneeId ? 2 : 1);
  return { ctx, chores: rows.sort((a, b) => mine(a) - mine(b)) };
}

/**
 * Share the household's repeating chores fairly by expected minutes a week, heaviest first.
 * Only people with a share > 0 take part (everyone by default).
 */
export async function splitChoresFairly(userId: string, memberIds?: string[]) {
  const { ctx, chores } = await listChores(userId);
  const people = ctx.members.filter((m) => !memberIds?.length || memberIds.includes(m.id));
  if (!people.length) throw new HouseholdError("Pick at least one person.");
  const items = chores.filter((c) => c.nextDue).map((c) => ({ id: c.id, minutesPerWeek: (c.estimatedMinutes ?? 15) * (c.repeatUnit ? timesPerWeek({ unit: c.repeatUnit, every: c.repeatEvery, weekdays: c.weekdays }) : 0.25) }));
  const { assignment, load } = fairSplit(items, people.map((p) => ({ id: p.id })));
  await db().transaction(async (tx) => {
    for (const [choreId, memberId] of assignment) await tx.update(s.chores).set({ assigneeId: memberId }).where(eq(s.chores.id, choreId));
  });
  return people.map((p) => ({ member: p, minutesPerWeek: Math.round(load.get(p.id) ?? 0) }));
}

// ---------------------------------------------------------------- shopping lists

export function listRepeat(l: Pick<s.ShoppingList, "repeatUnit" | "repeatEvery" | "weekdays" | "monthDay" | "startDate" | "endDate">): Repeat | null {
  return l.repeatUnit && l.startDate ? { unit: l.repeatUnit, every: l.repeatEvery, weekdays: l.weekdays, monthDay: l.monthDay, start: l.startDate, end: l.endDate } : null;
}

/**
 * The household's lists with their items. With `generateUntil`, repeating lists due by then are
 * made first; that only costs extra work on the rare visit when one is actually due.
 */
export async function listShoppingLists(userId: string, opts: { generateUntil?: string } = {}): Promise<{ ctx: HouseholdCtx; lists: { list: s.ShoppingList; items: s.ShoppingItem[]; totals: ReturnType<typeof listTotals> }[] }> {
  const ctx = await requireHousehold(userId);
  const hid = ctx.household.id;
  // Lists and their items in one go: items are found through the same household and list filter.
  const [lists, items] = await Promise.all([
    db()
      .select()
      .from(s.shoppingLists)
      .where(and(eq(s.shoppingLists.householdId, hid), isNull(s.shoppingLists.archivedAt)))
      .orderBy(sql`${s.shoppingLists.completedAt} desc nulls first`, sql`${s.shoppingLists.shopOn} asc nulls last`, desc(s.shoppingLists.createdAt)),
    db()
      .select()
      .from(s.shoppingItems)
      .where(
        and(
          eq(s.shoppingItems.householdId, hid),
          inArray(
            s.shoppingItems.listId,
            db()
              .select({ id: s.shoppingLists.id })
              .from(s.shoppingLists)
              .where(and(eq(s.shoppingLists.householdId, hid), isNull(s.shoppingLists.archivedAt))),
          ),
        ),
      )
      .orderBy(asc(s.shoppingItems.purchased), asc(s.shoppingItems.sortOrder), asc(s.shoppingItems.createdAt)),
  ]);
  const until = opts.generateUntil;
  if (until && lists.some((l) => l.isTemplate && l.nextRun && l.nextRun <= until)) {
    await generateDueLists(hid, until);
    return listShoppingLists(userId);
  }
  const byList = new Map<string, s.ShoppingItem[]>();
  for (const i of items) byList.set(i.listId, [...(byList.get(i.listId) ?? []), i]);
  return { ctx, lists: lists.map((l) => ({ list: l, items: byList.get(l.id) ?? [], totals: listTotals(byList.get(l.id) ?? []) })) };
}

async function getList(ctx: HouseholdCtx, id: string, ex: Executor = db()) {
  const [l] = await ex.select().from(s.shoppingLists).where(and(eq(s.shoppingLists.id, id), eq(s.shoppingLists.householdId, ctx.household.id)));
  if (!l) throw new HouseholdError("List not found.");
  return l;
}

function listValues(input: ShoppingListInput) {
  const isT = input.isTemplate;
  return {
    name: input.name,
    emoji: input.emoji,
    shopOn: isT ? null : input.shopOn,
    isTemplate: isT,
    repeatUnit: isT ? input.repeatUnit : null,
    repeatEvery: input.repeatEvery,
    weekdays: isT && input.repeatUnit === "week" && input.weekdays.length ? input.weekdays : null,
    monthDay: isT && input.repeatUnit === "month" ? input.monthDay : null,
    startDate: isT ? input.startDate : null,
    endDate: isT ? input.endDate : null,
  };
}

export async function createShoppingList(userId: string, input: ShoppingListInput, items: ShoppingItemInput[] = []) {
  const ctx = await requireHousehold(userId);
  const v = listValues(input);
  const rule = listRepeat(v);
  return db().transaction(async (tx) => {
    const [l] = await tx
      .insert(s.shoppingLists)
      .values({ householdId: ctx.household.id, createdBy: userId, ...v, nextRun: rule ? firstDateFrom(rule, v.startDate!) : null })
      .returning();
    if (items.length) await tx.insert(s.shoppingItems).values(items.map((i, n) => ({ ...i, listId: l!.id, householdId: ctx.household.id, sortOrder: n })));
    return l!;
  });
}

export async function updateShoppingList(userId: string, id: string, input: ShoppingListInput) {
  const ctx = await requireHousehold(userId);
  const l = await getList(ctx, id);
  const v = listValues({ ...input, isTemplate: l.isTemplate });
  const rule = listRepeat(v);
  await db()
    .update(s.shoppingLists)
    .set({ ...v, nextRun: rule ? (l.nextRun && l.nextRun >= (v.startDate ?? "") ? firstDateFrom(rule, l.nextRun) : firstDateFrom(rule, v.startDate!)) : null })
    .where(eq(s.shoppingLists.id, id));
}

export async function deleteShoppingList(userId: string, id: string) {
  const ctx = await requireHousehold(userId);
  await getList(ctx, id);
  await db().delete(s.shoppingLists).where(eq(s.shoppingLists.id, id));
}

/** Save a list's items as a template that makes a fresh list on its own repeat. */
export async function saveAsTemplate(userId: string, id: string, input: ShoppingListInput) {
  const ctx = await requireHousehold(userId);
  await getList(ctx, id);
  const items = await db().select().from(s.shoppingItems).where(eq(s.shoppingItems.listId, id)).orderBy(asc(s.shoppingItems.sortOrder));
  return createShoppingList(
    userId,
    { ...input, isTemplate: true },
    items.map((i) => ({ name: i.name, category: i.category, quantity: i.quantity, unit: i.unit, estimatedPrice: i.estimatedPrice, actualPrice: null, purchasedOn: null, priority: i.priority, notes: i.notes, inventoryId: i.inventoryId })),
  );
}

/**
 * Make the lists that templates are due to produce, up to `until` (a few days ahead, so the list is
 * ready before shopping day). One list per template and date, however often this runs.
 */
export async function generateDueLists(householdId: string, until: string) {
  const templates = await db()
    .select()
    .from(s.shoppingLists)
    .where(and(eq(s.shoppingLists.householdId, householdId), eq(s.shoppingLists.isTemplate, true), isNull(s.shoppingLists.archivedAt), isNotNull(s.shoppingLists.nextRun), lte(s.shoppingLists.nextRun, until)));
  let made = 0;
  for (const t of templates) {
    await db().transaction(async (tx) => {
      const rule = listRepeat(t);
      let run: string | null = t.nextRun;
      // Only the latest missed date gets a list: nobody needs three old copies of the same list.
      while (rule && run) {
        const after = nextDate(rule, run);
        if (!after || after > until) break;
        run = after;
      }
      if (!run) return;
      const [l] = await tx
        .insert(s.shoppingLists)
        .values({ householdId, createdBy: t.createdBy, name: t.name, emoji: t.emoji, shopOn: run, templateId: t.id })
        .onConflictDoNothing()
        .returning();
      if (l) {
        const items = await tx.select().from(s.shoppingItems).where(eq(s.shoppingItems.listId, t.id));
        if (items.length)
          await tx.insert(s.shoppingItems).values(
            items.map((i) => ({ listId: l.id, householdId, name: i.name, category: i.category, quantity: i.quantity, unit: i.unit, estimatedPrice: i.estimatedPrice, priority: i.priority, notes: i.notes, inventoryId: i.inventoryId, sortOrder: i.sortOrder })),
          );
        made++;
      }
      await tx.update(s.shoppingLists).set({ nextRun: rule ? nextDate(rule, run) : null }).where(eq(s.shoppingLists.id, t.id));
    });
  }
  return made;
}

export async function addItem(userId: string, listId: string, input: ShoppingItemInput) {
  const ctx = await requireHousehold(userId);
  await getList(ctx, listId);
  if (input.inventoryId) await getInventory(ctx, input.inventoryId);
  const [i] = await db().insert(s.shoppingItems).values({ ...input, listId, householdId: ctx.household.id }).returning();
  return i!;
}

async function getItem(ctx: HouseholdCtx, id: string, ex: Executor = db()) {
  const [i] = await ex.select().from(s.shoppingItems).where(and(eq(s.shoppingItems.id, id), eq(s.shoppingItems.householdId, ctx.household.id)));
  if (!i) throw new HouseholdError("Item not found.");
  return i;
}

export async function updateItem(userId: string, id: string, input: ShoppingItemInput) {
  const ctx = await requireHousehold(userId);
  await getItem(ctx, id);
  await db().update(s.shoppingItems).set(input).where(eq(s.shoppingItems.id, id));
}

export async function deleteItem(userId: string, id: string) {
  const ctx = await requireHousehold(userId);
  await getItem(ctx, id);
  await db().delete(s.shoppingItems).where(eq(s.shoppingItems.id, id));
}

/** Tick an item off (or back on). An actual price can be given while ticking. */
export async function setPurchased(userId: string, id: string, purchased: boolean, today: string, actualPrice?: number | null) {
  const ctx = await requireHousehold(userId);
  const i = await getItem(ctx, id);
  await db()
    .update(s.shoppingItems)
    .set({
      purchased,
      purchasedBy: purchased ? ctx.me.id : null,
      purchasedOn: purchased ? (i.purchasedOn ?? today) : null,
      actualPrice: actualPrice !== undefined ? actualPrice : i.actualPrice,
    })
    .where(eq(s.shoppingItems.id, id));
}

/**
 * Finish a shopping trip: bought items top up the inventory, and (unless turned off) the total is
 * recorded as an expense in the person's Money & Budgeting. A household budget alert follows if the
 * month's household spending is now over budget.
 */
export async function completeList(userId: string, id: string, today: string, opts: { record: boolean }) {
  const ctx = await requireHousehold(userId);
  const l = await getList(ctx, id);
  if (l.isTemplate) throw new HouseholdError("Templates can't be completed.");
  // Claim the list first, so a double click can't record the expense twice.
  const [claimed] = await db()
    .update(s.shoppingLists)
    .set({ completedAt: new Date(), completedOn: today, completedBy: userId })
    .where(and(eq(s.shoppingLists.id, id), isNull(s.shoppingLists.completedAt)))
    .returning();
  if (!claimed) throw new HouseholdError("This list is already done.");
  const items = await db().select().from(s.shoppingItems).where(eq(s.shoppingItems.listId, id));
  const t = listTotals(items);
  await db().transaction(async (tx) => {
    for (const i of items) {
      if (!i.purchased) continue;
      if (!i.purchasedOn) await tx.update(s.shoppingItems).set({ purchasedOn: today }).where(eq(s.shoppingItems.id, i.id));
      const invId =
        i.inventoryId ??
        (
          await tx
            .select({ id: s.inventoryItems.id })
            .from(s.inventoryItems)
            .where(and(eq(s.inventoryItems.householdId, ctx.household.id), sql`lower(${s.inventoryItems.name}) = ${i.name.toLowerCase()}`))
        )[0]?.id;
      if (invId)
        await tx
          .update(s.inventoryItems)
          .set({ quantity: sql`${s.inventoryItems.quantity} + ${i.quantity}`, lastPurchased: today })
          .where(and(eq(s.inventoryItems.id, invId), eq(s.inventoryItems.householdId, ctx.household.id)));
    }
  });
  let txnId: string | null = null;
  // A reopened list that already recorded its expense doesn't record it again.
  if (opts.record && t.actual > 0 && !l.transactionId) {
    await moneySetup(userId);
    const area = mainArea(items);
    const catName = area === "groceries" ? "food and groceries" : area === "cleaning" ? "utilities" : "other";
    const [cat] = await db()
      .select({ id: s.moneyCategories.id })
      .from(s.moneyCategories)
      .where(and(eq(s.moneyCategories.userId, userId), eq(s.moneyCategories.kind, "expense"), sql`lower(${s.moneyCategories.name}) = ${catName}`));
    const txn = await createTransaction(userId, { kind: "expense", amount: t.actual, currency: ctx.household.currency as Currency, categoryId: cat?.id ?? null, date: today, title: `${l.emoji} ${l.name}`, note: `${t.bought} items from the household shopping list`, paymentMethod: null });
    txnId = txn.id;
    await db().update(s.shoppingLists).set({ transactionId: txnId }).where(eq(s.shoppingLists.id, id));
  }
  await checkHouseholdBudget(ctx, today);
  return { totals: t, transactionId: txnId };
}

/** Reopen a finished list. The expense it recorded stays (delete it in Transactions if needed). */
export async function reopenList(userId: string, id: string) {
  const ctx = await requireHousehold(userId);
  await getList(ctx, id);
  await db().update(s.shoppingLists).set({ completedAt: null, completedOn: null, completedBy: null }).where(eq(s.shoppingLists.id, id));
}

// ---------------------------------------------------------------- inventory

async function getInventory(ctx: HouseholdCtx, id: string, ex: Executor = db()) {
  const [i] = await ex.select().from(s.inventoryItems).where(and(eq(s.inventoryItems.id, id), eq(s.inventoryItems.householdId, ctx.household.id)));
  if (!i) throw new HouseholdError("Inventory item not found.", "inventoryId");
  return i;
}

export async function listInventory(userId: string, today: string) {
  const ctx = await requireHousehold(userId);
  const rows = await db().select().from(s.inventoryItems).where(eq(s.inventoryItems.householdId, ctx.household.id)).orderBy(asc(s.inventoryItems.category), asc(s.inventoryItems.name));
  return { ctx, items: rows.map((i) => ({ item: i, state: stockState(i.quantity, i.minQuantity), replenish: replenishDate(i, today) })) };
}

export async function createInventory(userId: string, input: InventoryInput) {
  const ctx = await requireHousehold(userId);
  const [i] = await db().insert(s.inventoryItems).values({ ...input, householdId: ctx.household.id }).returning();
  return i!;
}

export async function updateInventory(userId: string, id: string, input: InventoryInput) {
  const ctx = await requireHousehold(userId);
  await getInventory(ctx, id);
  await db().update(s.inventoryItems).set(input).where(eq(s.inventoryItems.id, id));
}

/** Use some (negative) or add some (positive) without a shopping trip. */
export async function adjustInventory(userId: string, id: string, delta: number) {
  const ctx = await requireHousehold(userId);
  await getInventory(ctx, id);
  await db().update(s.inventoryItems).set({ quantity: sql`greatest(0, ${s.inventoryItems.quantity} + ${delta})` }).where(eq(s.inventoryItems.id, id));
}

export async function deleteInventory(userId: string, id: string) {
  const ctx = await requireHousehold(userId);
  await getInventory(ctx, id);
  await db().delete(s.inventoryItems).where(eq(s.inventoryItems.id, id));
}

/**
 * Put low or due inventory items on the next open shopping list (a new "Restock" list when there is
 * none). Items already on that list aren't added twice. Returns how many were added.
 */
export async function restockToList(userId: string, ids: string[] | "low", today: string) {
  const ctx = await requireHousehold(userId);
  const { items } = await listInventory(userId, today);
  const pick = ids === "low" ? items.filter((i) => i.state !== "ok" || (i.replenish && i.replenish <= today)) : items.filter((i) => ids.includes(i.item.id));
  if (!pick.length) return { added: 0, listId: null as string | null };
  const [open] = await db()
    .select()
    .from(s.shoppingLists)
    .where(and(eq(s.shoppingLists.householdId, ctx.household.id), eq(s.shoppingLists.isTemplate, false), isNull(s.shoppingLists.completedAt), isNull(s.shoppingLists.archivedAt)))
    .orderBy(sql`${s.shoppingLists.shopOn} asc nulls last`, asc(s.shoppingLists.createdAt))
    .limit(1);
  const list = open ?? (await createShoppingList(userId, { name: "Restock", emoji: "📦", shopOn: today, isTemplate: false, startDate: null, repeatUnit: null, repeatEvery: 1, weekdays: [], monthDay: null, endDate: null }));
  const existing = await db().select({ name: s.shoppingItems.name, inv: s.shoppingItems.inventoryId }).from(s.shoppingItems).where(eq(s.shoppingItems.listId, list.id));
  const have = new Set(existing.flatMap((e) => [e.inv, e.name.toLowerCase()]));
  let added = 0;
  for (const { item } of pick) {
    if (have.has(item.id) || have.has(item.name.toLowerCase())) continue;
    await db()
      .insert(s.shoppingItems)
      .values({ listId: list.id, householdId: ctx.household.id, name: item.name, category: item.category, quantity: Math.max(1, round2(item.minQuantity * 2 - item.quantity)), unit: item.unit, estimatedPrice: item.estimatedCost, inventoryId: item.id });
    added++;
  }
  return { added, listId: list.id };
}

// ---------------------------------------------------------------- spending and dashboard

/** Household spending from finished shopping lists between two dates, by area and by month. */
async function spending(householdId: string, from: string, to: string) {
  const rows = await db()
    .select({ item: s.shoppingItems, on: s.shoppingLists.completedOn })
    .from(s.shoppingItems)
    .innerJoin(s.shoppingLists, eq(s.shoppingLists.id, s.shoppingItems.listId))
    .where(and(eq(s.shoppingItems.householdId, householdId), eq(s.shoppingItems.purchased, true), isNotNull(s.shoppingLists.completedOn), gte(s.shoppingLists.completedOn, from), lte(s.shoppingLists.completedOn, to)));
  return rows.map((r) => ({ ...r.item, on: r.on! }));
}

export async function householdSpending(userId: string, today: string) {
  const ctx = await requireHousehold(userId);
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const twelve = DateTime.fromISO(monthStart(today)).minus({ months: 11 }).toISODate()!;
  const from = twelve < yearStart ? twelve : yearStart;
  const rows = await spending(ctx.household.id, from, today);
  const m = monthStart(today);
  const weekStart = DateTime.fromISO(today).minus({ days: DateTime.fromISO(today).weekday - 1 }).toISODate()!;
  const month = rows.filter((r) => r.on >= m);
  const months: { month: string; label: string; groceries: number; cleaning: number; maintenance: number; estimated: number }[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = DateTime.fromISO(m).minus({ months: i });
    const key = d.toISODate()!.slice(0, 7);
    const inM = rows.filter((r) => r.on.slice(0, 7) === key);
    months.push({ month: key, label: d.toFormat("LLL"), ...spendByArea(inM), estimated: round2(inM.reduce((n, r) => n + (r.estimatedPrice ?? 0), 0)) });
  }
  const sum = (xs: typeof rows) => round2(xs.reduce((n, r) => n + (r.actualPrice ?? r.estimatedPrice ?? 0), 0));
  return {
    ctx,
    week: sum(rows.filter((r) => r.on >= weekStart)),
    month: sum(month),
    year: sum(rows.filter((r) => r.on >= yearStart)),
    monthByArea: spendByArea(month),
    monthEstimated: round2(month.reduce((n, r) => n + (r.estimatedPrice ?? 0), 0)),
    months,
    biggest: Object.entries(
      month.reduce<Record<string, number>>((acc, r) => ((acc[r.category] = round2((acc[r.category] ?? 0) + (r.actualPrice ?? r.estimatedPrice ?? 0))), acc), {}),
    ).sort((a, b) => b[1] - a[1]),
  };
}

const AREA_BUDGET: Record<HouseholdArea, keyof s.Household> = { groceries: "budgetGroceries", cleaning: "budgetCleaning", maintenance: "budgetMaintenance" };

/** Notify everyone with an account once a month when household spending passes the budget (total or an area). */
async function checkHouseholdBudget(ctx: HouseholdCtx, today: string) {
  const m = monthStart(today);
  const rows = await spending(ctx.household.id, m, DateTime.fromISO(m).endOf("month").toISODate()!);
  const areas = spendByArea(rows);
  const total = round2(areas.groceries + areas.cleaning + areas.maintenance);
  const h = ctx.household;
  const over: { key: string; label: string; spent: number; budget: number }[] = [];
  if (h.budgetTotal && total > h.budgetTotal) over.push({ key: "total", label: "Household spending", spent: total, budget: h.budgetTotal });
  for (const a of ["groceries", "cleaning", "maintenance"] as const) {
    const b = h[AREA_BUDGET[a]] as number | null;
    if (b && areas[a] > b) over.push({ key: a, label: HOUSEHOLD_AREA_LABEL[a], spent: areas[a], budget: b });
  }
  for (const o of over) {
    for (const mem of ctx.members.filter((x) => x.userId)) {
      const [n] = await db()
        .insert(s.notifications)
        .values({
          userId: mem.userId!,
          fireKey: `hh-budget:${h.id}:${o.key}:${m}:${mem.userId}`,
          title: `🏠 ${o.label} is over budget`,
          body: `${formatMoney(o.spent, h.currency)} spent this month of ${formatMoney(o.budget, h.currency)}.`,
          url: "/lifestyle/household/spending",
          deliveredChannels: ["in_app"],
        })
        .onConflictDoNothing({ target: s.notifications.fireKey })
        .returning();
      if (n) await deliverNotification(n, ["in_app", "push"]).catch(() => {});
    }
  }
  return over.length;
}

export async function householdOverview(userId: string, today: string) {
  const ctx = await myHousehold(userId);
  if (!ctx) return null;
  const weekStart = DateTime.fromISO(today).minus({ days: DateTime.fromISO(today).weekday - 1 }).toISODate()!;
  const weekEnd = DateTime.fromISO(weekStart).plus({ days: 6 }).toISODate()!;
  const m = monthStart(today);
  const monthEnd = DateTime.fromISO(m).endOf("month").toISODate()!;
  const [choreRows, logs, lists, inv, spend] = await Promise.all([
    db().select().from(s.chores).where(and(eq(s.chores.householdId, ctx.household.id), isNull(s.chores.archivedAt))),
    db().select().from(s.choreLogs).where(and(eq(s.choreLogs.householdId, ctx.household.id), gte(s.choreLogs.doneOn, m < weekStart ? m : weekStart))).orderBy(desc(s.choreLogs.doneOn), desc(s.choreLogs.createdAt)),
    listShoppingLists(userId, { generateUntil: DateTime.fromISO(today).plus({ days: 3 }).toISODate()! }),
    listInventory(userId, today),
    householdSpending(userId, today),
  ]);
  const occ = choreOccurrences(choreRows, today, DateTime.fromISO(today).plus({ days: 7 }).toISODate()!);
  const todayList = choreRows.filter((c) => c.nextDue === today);
  const overdue = choreRows.filter((c) => c.nextDue && c.nextDue < today);
  // The next date of each chore, so a daily chore doesn't fill the list.
  const seen = new Set<string>();
  const upcoming = occ.filter((o) => o.date > today && !seen.has(o.chore.id) && seen.add(o.chore.id)).slice(0, 8);
  const doneLogs = logs.filter((l) => !l.skipped);
  const progress = (from: string, to: string) => {
    const done = doneLogs.filter((l) => l.dueDate >= from && l.dueDate <= to).length;
    const open = choreOccurrences(choreRows, from, to).filter((o) => o.date <= today).length;
    return { done, expected: done + open };
  };
  const byId = new Map(choreRows.map((c) => [c.id, c]));
  return {
    ctx,
    today: todayList,
    overdue,
    upcoming,
    completed: doneLogs.slice(0, 8).map((l) => ({ log: l, chore: byId.get(l.choreId) ?? null })),
    week: progress(weekStart, weekEnd),
    month: progress(m, monthEnd),
    lists: lists.lists.filter((l) => !l.list.isTemplate && !l.list.completedAt).slice(0, 4),
    templates: lists.lists.filter((l) => l.list.isTemplate),
    low: inv.items.filter((i) => i.state !== "ok"),
    inventoryCount: inv.items.length,
    spend,
    schedule: choreOccurrences(choreRows, weekStart, weekEnd),
    weekStart,
  };
}

// ---------------------------------------------------------------- jobs

/**
 * Daily household jobs: lists from templates, chore reminders on the day, and low-stock alerts.
 * Every notification has a fire key, so running often never repeats one.
 */
export async function runHouseholdJobs(now = new Date()) {
  const hs = await db()
    .select({ h: s.households, tz: s.userPreferences.timezone })
    .from(s.households)
    .innerJoin(s.userPreferences, eq(s.userPreferences.userId, s.households.ownerId));
  let sent = 0;
  for (const { h, tz } of hs) {
    const today = todayIn(tz, now);
    await generateDueLists(h.id, DateTime.fromISO(today).plus({ days: 3 }).toISODate()!);
    const people = await db().select().from(s.householdMembers).where(and(eq(s.householdMembers.householdId, h.id), eq(s.householdMembers.active, true), isNotNull(s.householdMembers.userId)));
    const due = await db().select().from(s.chores).where(and(eq(s.chores.householdId, h.id), eq(s.chores.remind, true), isNull(s.chores.archivedAt), eq(s.chores.nextDue, today)));
    for (const c of due) {
      const to = c.assigneeId ? people.filter((p) => p.id === c.assigneeId) : people;
      for (const p of to) sent += await notify(p.userId!, `chore:${c.id}:${today}:${p.userId}`, `🧹 ${c.title} today${c.dueTime ? ` by ${c.dueTime}` : ""}`, c.description || "Tick it off in Household when it's done.", "/lifestyle/household/chores");
    }
    const low = await db().select().from(s.inventoryItems).where(and(eq(s.inventoryItems.householdId, h.id), sql`${s.inventoryItems.quantity} <= ${s.inventoryItems.minQuantity}`));
    for (const i of low) {
      for (const p of people) sent += await notify(p.userId!, `stock:${i.id}:${i.lastPurchased ?? "never"}:${p.userId}`, `📦 Running low: ${i.name}`, `${i.quantity} ${i.unit} left. Add it to your shopping list from Household.`, "/lifestyle/household/inventory");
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

/** Whether anyone else is in the person's household (for showing names in My Day). */
export function isShared(ctx: HouseholdCtx) {
  return ctx.members.some((m) => m.userId && m.id !== ctx.me.id);
}



/** The person's household and everything in it, for their data export (invite secrets left out). */
export async function exportHousehold(userId: string) {
  const ctx = await myHousehold(userId);
  if (!ctx) return null;
  const id = ctx.household.id;
  const [chores, choreLogs, shoppingLists, shoppingItems, inventory] = await Promise.all([
    db().select().from(s.chores).where(eq(s.chores.householdId, id)),
    db().select().from(s.choreLogs).where(eq(s.choreLogs.householdId, id)),
    db().select().from(s.shoppingLists).where(eq(s.shoppingLists.householdId, id)),
    db().select().from(s.shoppingItems).where(eq(s.shoppingItems.householdId, id)),
    db().select().from(s.inventoryItems).where(eq(s.inventoryItems.householdId, id)),
  ]);
  return { household: ctx.household, members: ctx.members, chores, choreLogs, shoppingLists, shoppingItems, inventory };
}
