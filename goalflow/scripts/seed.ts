/**
 * Demo data: `npm run db:seed`. Creates (or recreates) demo@goalflow.local with a goal hierarchy,
 * two weeks of tasks and focus sessions, habits with six weeks of check-ins, notes and a journal entry, so every screen has something
 * to show. It also creates a demo partner and two friends with a couples goal and a friends' reading challenge, so the
 * Together screens (shared tasks, daily and weekly views) have something to show. Refuses to run against NODE_ENV=production unless SEED_FORCE=1.
 */
import { and, eq } from "drizzle-orm";
import { addDays, localToInstant, periodContaining, todayIn } from "../src/lib/domain/periods";
import { TaskSchema } from "../src/lib/validation/task";
import { closeDb, db } from "../src/server/db/client";
import * as s from "../src/server/db/schema";
import { getPreferences, registerUser } from "../src/server/services/account";
import { createGoal, recordProgress } from "../src/server/services/goals";
import { createHabit, logHabit, setCheckin } from "../src/server/services/habits";
import { createNote, journalFor, saveNote, setMood } from "../src/server/services/notes";
import { createTask, materializeRecurring, setTaskStatus } from "../src/server/services/tasks";
import { saveManualSession } from "../src/server/services/timer";
import { SharedGoalSettingsSchema, SharedMilestoneSchema, SharedTaskSchema, TogetherGoalSchema } from "../src/lib/validation/shared-goal";
import { acceptInvite, addSharedMilestone, createTogetherGoal, recordSharedProgress, toggleSharedMilestone, updateSharedGoal } from "../src/server/services/shared-goals";
import { snapshotSharedGoals } from "../src/server/services/goal-progress";
import { postComment, toggleReaction } from "../src/server/services/collaboration";
import { createSharedTask, setSharedTaskDone } from "../src/server/services/shared-tasks";
import { BillSchema, MoneySettingsSchema, SavingsGoalSchema, TransactionSchema } from "../src/lib/validation/money";
import { addMonths } from "../src/lib/domain/money";
import { ChoreSchema, HouseholdSchema, InventorySchema, ShoppingItemSchema, ShoppingListSchema } from "../src/lib/validation/household";
import { CHORE_PRESETS } from "../src/lib/constants";
import * as hh from "../src/server/services/household";
import * as tv from "../src/server/services/travel";
import { DestinationSchema, TripItemSchema, TripSchema } from "../src/lib/validation/travel";
import { categoryIdsByName, contributeToSavings, listBills, createBill, createSavingsGoal, createTransaction, payBill, saveMoneySettings, setBudgetLimit } from "../src/server/services/money";

const EMAIL = process.env.SEED_EMAIL ?? "demo@goalflow.local";
const PASSWORD = process.env.SEED_PASSWORD ?? "goalflow-demo-password";
const TZ = process.env.SEED_TIMEZONE ?? "UTC";

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.SEED_FORCE !== "1") {
    console.error("Refusing to seed a production database. Set SEED_FORCE=1 if you really mean it.");
    process.exit(1);
  }
  await db().delete(s.users).where(eq(s.users.email, EMAIL.toLowerCase()));
  const user = await registerUser({ name: "Demo User", email: EMAIL, password: PASSWORD, timezone: TZ });
  await db().update(s.userPreferences).set({ onboarded: true }).where(eq(s.userPreferences.userId, user.id));
  const prefs = (await getPreferences(user.id))!;
  const today = todayIn(TZ);
  const year = periodContaining("year", today, TZ);
  const half = periodContaining("half", today, TZ);
  const quarter = periodContaining("quarter", today, TZ);
  const month = periodContaining("month", today, TZ);
  const week = periodContaining("week", today, TZ, prefs.weekStartsOn);

  const base = { description: "", category: "education" as const, direction: "increase" as const, startValue: 0, currentValue: 0, priority: "high" as const, status: "active" as const, weight: 1 };
  // A week goal must sit inside its month, so clip weeks that cross a month boundary.
  const weekStart = week.start < month.start ? month.start : week.start;
  const weekEnd = week.end > month.end ? month.end : week.end;
  const yearGoal = await createGoal(user.id, { ...base, title: "Read 24 books", level: "year", parentId: null, startDate: year.start, targetDate: year.end, metricType: "numeric", unit: "books", targetValue: 24, estimatedHours: 240 });
  const halfGoal = await createGoal(user.id, { ...base, title: "Read 12 books", level: "half", parentId: yearGoal.id, startDate: half.start, targetDate: half.end, metricType: "numeric", unit: "books", targetValue: 12, estimatedHours: 120 });
  const qGoal = await createGoal(user.id, { ...base, title: "Read 6 books", level: "quarter", parentId: halfGoal.id, startDate: quarter.start, targetDate: quarter.end, metricType: "numeric", unit: "books", targetValue: 6, estimatedHours: 60 });
  const mGoal = await createGoal(user.id, { ...base, title: "Read 2 books", level: "month", parentId: qGoal.id, startDate: month.start, targetDate: month.end, metricType: "tasks", unit: "", targetValue: null, estimatedHours: 20 });
  const wGoal = await createGoal(user.id, { ...base, title: "Read 120 pages", level: "week", parentId: mGoal.id, startDate: weekStart, targetDate: weekEnd, metricType: "numeric", unit: "pages", targetValue: 120, estimatedHours: 5 });
  await recordProgress(user.id, yearGoal.id, 15, "Seed data");
  await recordProgress(user.id, wGoal.id, 45, "Seed data");
  const fitness = await createGoal(user.id, { ...base, title: "Run a half marathon", category: "health", level: "year", parentId: null, startDate: year.start, targetDate: year.end, metricType: "milestones", unit: "", targetValue: null, estimatedHours: 150 });

  // Two weeks of history plus the next few days.
  const plan: [number, string, string, number, string | null, "done" | "todo"][] = [];
  for (let d = -13; d <= 3; d++) {
    plan.push([d, "Read 30 pages", "07:00", 45, mGoal.id, d < 0 && d % 4 !== 0 ? "done" : "todo"]);
    if (d % 2 === 0) plan.push([d, "Run 5 km", "18:00", 40, fitness.id, d < 0 ? "done" : "todo"]);
  }
  plan.push([0, "Write book notes", "20:00", 30, mGoal.id, "todo"], [1, "Plan next month's reading list", "09:00", 30, qGoal.id, "todo"]);
  for (const [offset, title, time, minutes, goalId, status] of plan) {
    const date = addDays(today, offset);
    const t = await createTask(user.id, prefs, TaskSchema.parse({ title, scheduledStart: `${date}T${time}`, durationMinutes: String(minutes), estimatedMinutes: String(minutes), goalId: goalId ?? "", allowOverlap: "on" }));
    if (status === "done") {
      const start = localToInstant(date, time, TZ);
      const actual = Math.round(minutes * (0.8 + (Math.abs(offset * 7919) % 50) / 100));
      await saveManualSession(user.id, { taskId: t.id, startedAt: start, endedAt: new Date(start.getTime() + actual * 60_000), kind: "focus", note: "" });
      await setTaskStatus(user.id, prefs, t.id, "done");
      await db().update(s.tasks).set({ completedAt: new Date(start.getTime() + actual * 60_000) }).where(eq(s.tasks.id, t.id));
    }
  }

  // Habits: a daily one with a long streak, a weekday one with a few misses, a 3×/week one,
  // an amount (water), a time habit (meditation) and one to quit (late-night snacks).
  const habitStart = addDays(today, -42);
  const check = { kind: "build" as const, measure: "check" as const, target: null, unit: "", reminderTime: null };
  const habitPlan = [
    { ...check, emoji: "📚" as const, color: "violet" as const, routine: "evening" as const, title: "Read for 20 minutes", frequency: "daily" as const, days: [1, 2, 3, 4, 5, 6, 7], times: 7, goalId: yearGoal.id, reminderTime: "21:00", skip: (d: number) => d === -30 || d === -17 },
    { ...check, emoji: "🧘" as const, color: "teal" as const, routine: "morning" as const, title: "Stretch in the morning", frequency: "specific_days" as const, days: [1, 2, 3, 4, 5], times: 5, goalId: null, skip: (d: number) => d % 6 === 0 },
    { ...check, emoji: "💪" as const, color: "coral" as const, routine: "anytime" as const, title: "Strength workout", frequency: "weekly" as const, days: [1, 2, 3, 4, 5, 6, 7], times: 3, goalId: fitness.id, skip: (d: number) => Math.abs(d) % 3 !== 0 },
    { ...check, emoji: "💧" as const, color: "sky" as const, routine: "anytime" as const, title: "Drink water", measure: "amount" as const, target: 8, unit: "glasses", frequency: "daily" as const, days: [1, 2, 3, 4, 5, 6, 7], times: 7, goalId: null, reminderTime: "15:00", skip: () => false, value: (d: number) => 4 + (Math.abs(d * 7) % 6) },
    { ...check, emoji: "🧠" as const, color: "indigo" as const, routine: "morning" as const, title: "Meditate", measure: "duration" as const, target: 15, frequency: "daily" as const, days: [1, 2, 3, 4, 5, 6, 7], times: 7, goalId: null, skip: (d: number) => d % 5 === 0, value: (d: number) => [10, 15, 20, 15][Math.abs(d) % 4]! },
    { ...check, emoji: "🍎" as const, color: "orange" as const, routine: "evening" as const, title: "Late-night snacks", kind: "quit" as const, frequency: "daily" as const, days: [1, 2, 3, 4, 5, 6, 7], times: 7, goalId: fitness.id, skip: (d: number) => !(d === -25 || d === -11), slip: true },
  ];
  for (const { skip, days, times, value, slip, ...hp } of habitPlan as ((typeof habitPlan)[number] & { value?: (d: number) => number; slip?: boolean })[]) {
    const h = await createHabit(user.id, { ...hp, description: "", daysOfWeek: days, timesPerWeek: times, startDate: habitStart });
    for (let d = -42; d < 0; d++) {
      const date = addDays(today, d);
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
      if (skip(d) || (hp.frequency === "specific_days" && !days.includes(weekday))) continue;
      if (value) await logHabit(user.id, h.id, date, { value: value(d) }, today);
      else await setCheckin(user.id, h.id, date, !slip, today);
    }
  }

  const n = await createNote(user.id, { kind: "goal", title: "Reading list", body: "", goalId: yearGoal.id, taskId: null, workSessionId: null, reviewReportId: null });
  await saveNote(user.id, n.id, { title: "Reading list", body: "Atomic Habits\nThe Name of the Wind\nSapiens\nDeep Work", tags: ["reading", "ideas"], goalId: yearGoal.id, taskId: null });
  const j = await journalFor(user.id, addDays(today, -1));
  await saveNote(user.id, j.id, { title: j.title, body: "Good reading streak. Skipped the run because of rain; moved it to tomorrow.", tags: ["reflection"], goalId: null, taskId: null });
  // A few weeks of journal moods, so the mood strip has something to show.
  for (let d = -20; d <= -1; d++) {
    if (d % 7 === -3) continue;
    const entry = d === -1 ? j : await journalFor(user.id, addDays(today, d));
    await setMood(user.id, entry.id, [4, 5, 3, 4, 2, 4, 5][Math.abs(d) % 7]!);
  }

  // A word of the year and a small vision board.
  await db().insert(s.yearVisions).values({
    userId: user.id,
    year: Number(today.slice(0, 4)),
    word: "Bloom",
    intention: "Grow a little every day: read more, move my body, and make time for the people I love.",
    color: "pink",
    items: [
      { emoji: "📚", text: "Read 24 books" },
      { emoji: "🏃", text: "Run a half marathon" },
      { emoji: "🏡", text: "Our first home" },
      { emoji: "🧘", text: "Calm mornings" },
      { emoji: "✈️", text: "One big trip" },
      { emoji: "❤️", text: "More family time" },
    ],
  });

  await seedTogether(user.id, prefs, today);
  await seedMoney(user.id, today);
  await seedHousehold(user.id, today);
  await seedTravel(user.id, today);

  console.log(`Seeded ${EMAIL} / ${PASSWORD} (timezone ${TZ}).`);
  await closeDb();
}

/** Six months of income and spending in ETB, budgets, savings goals and bills for Money & Budgeting. */
async function seedMoney(userId: string, today: string) {
  await saveMoneySettings(userId, MoneySettingsSchema.parse({ currency: "ETB", monthlyIncome: 45000, method: "50_30_20", carryOver: "on", rates: { USD: 155 } }));
  const names = ["Salary", "Freelance income", "Food and groceries", "Transportation", "Rent", "Utilities", "Health and fitness", "Shopping", "Entertainment", "Family support", "Education"];
  const c = await categoryIdsByName(userId, names);
  const id = (n: string) => c.get(n.toLowerCase())!;
  const thisMonth = `${today.slice(0, 7)}-01`;
  const day = (month: string, d: number) => `${month.slice(0, 8)}${String(d).padStart(2, "0")}`;
  const add = (kind: "income" | "expense", amount: number, cat: string, date: string, title: string, paymentMethod = "mobile_money", currency = "ETB") =>
    date <= today ? createTransaction(userId, TransactionSchema.parse({ kind, amount, currency, categoryId: id(cat), date, title, paymentMethod })) : null;
  for (let i = 5; i >= 0; i--) {
    const m = addMonths(thisMonth, -i);
    const wobble = (n: number) => Math.round(n * (0.85 + ((i * 37) % 30) / 100));
    await add("income", 45000, "Salary", day(m, 1), "Monthly salary", "bank_transfer");
    if (i % 2 === 0) await add("income", 120, "Freelance income", day(m, 12), "Logo design project", "bank_transfer", "USD");
    // The last two months' rent is recorded by paying the Rent bill below.
    if (i > 1) await add("expense", 12000, "Rent", day(m, 2), "Rent", "bank_transfer");
    for (const d of [3, 10, 17, 24]) await add("expense", wobble(1900), "Food and groceries", day(m, d), d === 3 ? "Monthly groceries" : "Market: fruit and vegetables", "cash");
    await add("expense", wobble(1600), "Transportation", day(m, 6), "Ride-hailing and taxis");
    if (i > 1) await add("expense", wobble(1450), "Utilities", day(m, 8), "Electricity and water");
    if (i > 1) await add("expense", 1500, "Health and fitness", day(m, 5), "Gym membership", "card");
    await add("expense", wobble(2600), "Shopping", day(m, 14), i % 2 ? "New shoes" : "Clothes");
    await add("expense", wobble(1300), "Entertainment", day(m, 20), "Cinema and dinner out", "card");
    await add("expense", 3000, "Family support", day(m, 4), "Support for mum");
    if (i % 3 === 0) await add("expense", 2200, "Education", day(m, 15), "Online course", "card");
  }
  for (const [cat, amount] of [["Food and groceries", 8000], ["Transportation", 1800], ["Rent", 12000], ["Utilities", 1600], ["Shopping", 2500], ["Entertainment", 1500], ["Family support", 3000]] as const) {
    await setBudgetLimit(userId, id(cat), addMonths(thisMonth, -2), amount);
  }
  const goals = [
    { name: "Emergency fund", emoji: "🛟", color: "teal", targetAmount: 150000, savedAmount: 62000, targetDate: `${Number(today.slice(0, 4)) + 1}-06-30`, monthlyContribution: 6000, priority: "high" },
    { name: "New MacBook", emoji: "💻", color: "violet", targetAmount: 180000, savedAmount: 54000, targetDate: `${Number(today.slice(0, 4)) + 1}-09-30`, monthlyContribution: 9000, priority: "medium" },
    { name: "Trip to Zanzibar", emoji: "🏖️", color: "sky", targetAmount: 90000, savedAmount: 21000, targetDate: `${Number(today.slice(0, 4)) + 1}-12-15`, monthlyContribution: 4000, priority: "medium" },
  ] as const;
  for (const g of goals) {
    // Saved before this year's history, then one contribution a month for the last six months.
    const sg = await createSavingsGoal(userId, SavingsGoalSchema.parse({ ...g, savedAmount: g.savedAmount - 5 * g.monthlyContribution, currency: "ETB", linkGoal: g.name !== "Trip to Zanzibar" }), today);
    for (let i = 5; i >= 0; i--) {
      const d = day(addMonths(thisMonth, -i), 3);
      if (d <= today) await contributeToSavings(userId, sg.id, { amount: g.monthlyContribution, date: d, record: true });
    }
  }
  const bill = (name: string, emoji: string, amount: number, cat: string, monthDay: number, extra: Record<string, unknown> = {}) =>
    createBill(userId, BillSchema.parse({ name, emoji, amount, currency: "ETB", categoryId: id(cat), repeatUnit: "month", repeatEvery: 1, monthDay, startDate: day(addMonths(thisMonth, -1), monthDay), remindDaysBefore: 2, ...extra }));
  const rent = await bill("Rent", "🏠", 12000, "Rent", 2);
  const internet = await bill("Internet", "🌐", 1500, "Utilities", 28);
  await bill("Electricity", "💡", 900, "Utilities", 8);
  await bill("Water", "💧", 350, "Utilities", 10, { repeatEvery: 2 });
  await bill("Gym membership", "💪", 1500, "Health and fitness", 5);
  await createBill(userId, BillSchema.parse({ name: "Streaming", emoji: "🎬", amount: 7.99, currency: "USD", categoryId: id("Entertainment"), repeatUnit: "month", repeatEvery: 1, startDate: addDays(today, 3), remindDaysBefore: 1 }));
  // Last month's bills were paid on time; this month's internet is still waiting.
  // Every bill was paid on its due date, except this month's internet, which is still waiting.
  for (const b of await listBills(userId)) {
    let next = b.nextDue;
    while (next && next < today && !(b.id === internet.id && next >= thisMonth)) {
      await payBill(userId, b.id, { amount: b.amount, date: next, paymentMethod: b.id === rent.id ? "bank_transfer" : "mobile_money" });
      next = (await listBills(userId)).find((x) => x.id === b.id)!.nextDue;
    }
  }
}

/**
 * A shared household for the demo user, Sam (who joins by invite) and Lily (no account): two weeks of
 * chores done between them, a repeating grocery list, finished trips over the last months and an inventory.
 */
async function seedHousehold(userId: string, today: string) {
  const [sam] = await db().select().from(s.users).where(eq(s.users.email, DEMO_FRIENDS[0]!.email));
  if (sam) await hh.leaveHousehold(sam.id).catch(() => {});
  await hh.createHousehold(userId, HouseholdSchema.parse({ name: "Our home", size: 3, currency: "ETB", budgetTotal: 14000, budgetGroceries: 10000, budgetCleaning: 2500, budgetMaintenance: 1500 }), "Demo User");
  if (sam) await hh.acceptInvite(sam.id, await hh.createInvite(userId), "Sam");
  await hh.addPerson(userId, { name: "Lily", color: "orange" });
  const ctx = (await hh.myHousehold(userId))!;
  const [me, partner, kid] = [ctx.me, ctx.members.find((m) => m.name === "Sam"), ctx.members.find((m) => m.name === "Lily")];
  const start = addDays(today, -14);
  const picks = ["Wash the dishes", "Clean the kitchen", "Sweep and mop", "Vacuum", "Clean the bathroom", "Do the laundry", "Change bed sheets", "Take out the trash", "Grocery shopping", "Water the plants", "Clean the refrigerator", "Deep clean the house"];
  const who = [me, partner, me, partner, me, partner, me, kid, partner, kid, me, partner];
  const chores = await hh.createChores(
    userId,
    picks.map((t, i) => {
      const p = CHORE_PRESETS.find((x) => x.title === t)!;
      return ChoreSchema.parse({ title: t, category: p.category, estimatedMinutes: p.minutes, startDate: p.unit === "month" ? addDays(today, i) : p.unit === "week" && !p.weekdays ? addDays(start, i % 6) : start, repeatUnit: p.unit, repeatEvery: p.every, weekdays: p.weekdays ?? [], assigneeId: who[i]?.id ?? null, remind: i % 3 === 0, priority: t === "Clean the bathroom" ? "high" : "medium" });
    }),
  );
  await hh.createChore(userId, ChoreSchema.parse({ title: "Fix the dripping tap", category: "maintenance", estimatedMinutes: 30, startDate: addDays(today, 2), dueTime: "18:00", assigneeId: partner?.id ?? null, priority: "high", notes: "Washers are in the drawer under the sink." }));
  // Two weeks of history, shared between the two adults; the bathroom was missed and is overdue.
  for (const [n, c] of chores.entries()) {
    let next = c.nextDue;
    let k = 0;
    while (next && next < today && c.title !== "Clean the bathroom") {
      const by = sam && (c.assigneeId === partner?.id || (k + n) % 3 === 0) ? sam.id : userId;
      next = (await hh.completeChore(by, c.id, next, { skip: c.title === "Vacuum" && k === 0 })).nextDue;
      k++;
    }
  }
  // Washing up counts towards a habit streak; ticking the chore off checks the habit in.
  const dishes = chores.find((c) => c.title === "Wash the dishes");
  if (dishes) await hh.trackChoreAsHabit(userId, dishes.id, today);
  // Part of today is already done.
  for (const c of chores.filter((x) => ["Wash the dishes", "Water the plants", "Take out the trash"].includes(x.title))) {
    const [now] = await db().select().from(s.chores).where(eq(s.chores.id, c.id));
    if (now?.nextDue === today) await hh.completeChore(c.title === "Wash the dishes" ? userId : (sam?.id ?? userId), c.id, today);
  }

  const list = (input: Record<string, unknown>, items: Record<string, unknown>[]) =>
    hh.createShoppingList(userId, ShoppingListSchema.parse(input), items.map((i) => ShoppingItemSchema.parse(i)));
  const weekly = [
    { name: "Teff injera", category: "groceries", quantity: 10, unit: "pcs", estimatedPrice: 250 },
    { name: "Tomatoes", category: "produce", quantity: 2, unit: "kg", estimatedPrice: 120 },
    { name: "Onions", category: "produce", quantity: 3, unit: "kg", estimatedPrice: 150 },
    { name: "Eggs", category: "meat_dairy", quantity: 12, unit: "pcs", estimatedPrice: 180 },
    { name: "Milk", category: "meat_dairy", quantity: 3, unit: "l", estimatedPrice: 210 },
    { name: "Bananas", category: "produce", quantity: 1, unit: "kg", estimatedPrice: 60 },
  ];
  await list({ name: "Weekly market", emoji: "🥬", isTemplate: true, repeatUnit: "week", repeatEvery: 1, weekdays: [6], startDate: addDays(today, 1) }, weekly);
  await list({ name: "Monthly cleaning supplies", emoji: "🧽", isTemplate: true, repeatUnit: "month", repeatEvery: 1, monthDay: 1, startDate: addDays(today, 3) }, [
    { name: "Dish soap", category: "cleaning", quantity: 2, unit: "bottles", estimatedPrice: 160 },
    { name: "Laundry powder", category: "laundry", quantity: 1, unit: "kg", estimatedPrice: 350 },
    { name: "Bleach", category: "cleaning", quantity: 1, unit: "l", estimatedPrice: 120 },
    { name: "Toilet paper", category: "toiletries", quantity: 12, unit: "rolls", estimatedPrice: 420 },
  ]);
  // Finished trips for the last six months, so spending has a history (not recorded in Money again: seedMoney has groceries).
  for (let i = 6; i >= 1; i--) {
    for (const [d, items, name] of [
      [i * 30 - 2, weekly, "Weekly market"],
      [i * 30 - 10, [...weekly, { name: "Cooking oil", category: "groceries", quantity: 3, unit: "l", estimatedPrice: 900 }], "Big shop"],
      [i * 30 - 5, [{ name: "Dish soap", category: "cleaning", quantity: 2, unit: "bottles", estimatedPrice: 160 }, { name: "Toilet paper", category: "toiletries", quantity: 12, unit: "rolls", estimatedPrice: 420 }, ...(i % 3 === 0 ? [{ name: "Light bulbs", category: "appliances", quantity: 4, unit: "pcs", estimatedPrice: 600 }] : [])], "Supplies"],
    ] as const) {
      const on = addDays(today, -d);
      const l = await list({ name, emoji: name === "Supplies" ? "🧽" : "🛒", shopOn: on }, items as Record<string, unknown>[]);
      for (const [j, it] of (await db().select().from(s.shoppingItems).where(eq(s.shoppingItems.listId, l.id))).entries()) {
        await hh.setPurchased(userId, it.id, true, on, Math.round((it.estimatedPrice ?? 0) * (0.9 + ((i + j) % 4) * 0.08)));
      }
      await hh.completeList(sam && i % 2 ? sam.id : userId, l.id, on, { record: false });
    }
  }
  const open = await list({ name: "Saturday market", emoji: "🛒", shopOn: addDays(today, 2) }, [...weekly, { name: "Coffee beans", category: "groceries", quantity: 1, unit: "kg", estimatedPrice: 700, priority: "high" }, { name: "Spinach", category: "produce", quantity: 2, unit: "bunches", estimatedPrice: 40 }]);
  const firstTwo = (await db().select().from(s.shoppingItems).where(eq(s.shoppingItems.listId, open.id))).slice(0, 2);
  for (const it of firstTwo) await hh.setPurchased(userId, it.id, true, today, it.estimatedPrice);

  const inv = (name: string, category: string, quantity: number, unit: string, minQuantity: number, estimatedCost: number, extra: Record<string, unknown> = {}) =>
    hh.createInventory(userId, InventorySchema.parse({ name, category, quantity, unit, minQuantity, estimatedCost, ...extra }));
  // Lists above topped some of these up by name; set the real amounts afterwards.
  for (const it of await db().select().from(s.inventoryItems).where(eq(s.inventoryItems.householdId, ctx.household.id))) await db().delete(s.inventoryItems).where(eq(s.inventoryItems.id, it.id));
  await inv("Teff flour", "groceries", 8, "kg", 5, 1100, { repeatUnit: "month", repeatEvery: 1, lastPurchased: addDays(today, -20) });
  await inv("Rice", "groceries", 1, "kg", 2, 180);
  await inv("Cooking oil", "groceries", 2, "l", 1, 300, { repeatUnit: "month", repeatEvery: 1, lastPurchased: addDays(today, -10) });
  await inv("Berbere", "groceries", 0.5, "kg", 0.25, 400);
  await inv("Toilet paper", "toiletries", 3, "rolls", 4, 35);
  await inv("Dish soap", "cleaning", 1, "bottles", 1, 80);
  await inv("Laundry powder", "laundry", 2, "kg", 1, 350);
  await inv("Bath soap", "personal_care", 0, "bars", 2, 45);
  await inv("Light bulbs", "appliances", 3, "pcs", 2, 150);
  await inv("Coffee beans", "groceries", 0.5, "kg", 0.5, 700, { repeatUnit: "week", repeatEvery: 2, lastPurchased: addDays(today, -12) });
}

/** Dream destinations, a shared beach trip coming up (with a passport that needs renewing) and a past trip. */
async function seedTravel(userId: string, today: string) {
  const dest = (v: Record<string, unknown>) => tv.createDestination(userId, DestinationSchema.parse({ currency: "ETB", shared: true, ...v }));
  const zanzibar = await dest({ name: "Zanzibar", country: "Tanzania", emoji: "🏝️", status: "planning", bestTime: "June to October", estimatedCost: 90000, notes: "Stone Town, spice tour and the beaches of Nungwi." });
  const lalibela = await dest({ name: "Lalibela", country: "Ethiopia", emoji: "⛪", status: "visited", visitedOn: addDays(today, -90), estimatedCost: 25000 });
  await dest({ name: "Simien Mountains", country: "Ethiopia", emoji: "🏔️", status: "dream", bestTime: "September to November", estimatedCost: 30000, notes: "Trek to Ras Dashen and see the gelada monkeys." });
  await dest({ name: "Maasai Mara", country: "Kenya", emoji: "🦁", status: "dream", bestTime: "July to October", estimatedCost: 140000, notes: "The great migration." });
  await dest({ name: "Kyoto", country: "Japan", emoji: "⛩️", status: "dream", bestTime: "Spring", estimatedCost: 380000, currency: "ETB" });
  await dest({ name: "Danakil Depression", country: "Ethiopia", emoji: "🌋", status: "dream", bestTime: "November to March", estimatedCost: 45000 });
  // The Zanzibar savings goal from Money & Budgeting belongs to this destination.
  const [goal] = await db().select().from(s.savingsGoals).where(and(eq(s.savingsGoals.userId, userId), eq(s.savingsGoals.name, "Trip to Zanzibar")));
  if (goal) await db().update(s.travelDestinations).set({ savingsGoalId: goal.id }).where(eq(s.travelDestinations.id, zanzibar.id));

  const start = addDays(today, 40);
  const trip = await tv.createTrip(userId, TripSchema.parse({ title: "Zanzibar beach week", emoji: "🏝️", destinationId: zanzibar.id, startDate: start, endDate: addDays(start, 6), travelers: 2, currency: "ETB", budget: 90000, shared: true }), { packing: true });
  if (goal) await db().update(s.trips).set({ savingsGoalId: goal.id }).where(eq(s.trips.id, trip.id));
  const item = (v: Record<string, unknown>) => tv.addTripItem(userId, trip.id, TripItemSchema.parse(v));
  await item({ kind: "booking", title: "Flights Addis Ababa ⇄ Zanzibar", category: "flight", date: start, time: "08:40", cost: 38000, done: true, notes: "ET 813" });
  await item({ kind: "booking", title: "Guesthouse in Stone Town, 2 nights", category: "stay", date: start, cost: 9000, done: true });
  await item({ kind: "booking", title: "Beach bungalow in Nungwi, 4 nights", category: "stay", date: addDays(start, 2), cost: 22000 });
  await item({ kind: "booking", title: "Spice farm tour", category: "activity", date: addDays(start, 1), cost: 3000 });
  await item({ kind: "plan", title: "Arrive and walk around Stone Town", date: start, time: "14:00", location: "Stone Town" });
  await item({ kind: "plan", title: "Sunset dinner at Forodhani Gardens", date: start, time: "18:30", location: "Forodhani Gardens" });
  await item({ kind: "plan", title: "Spice farm tour", date: addDays(start, 1), time: "09:00", cost: 3000 });
  await item({ kind: "plan", title: "Transfer to Nungwi", date: addDays(start, 2), time: "11:00" });
  await item({ kind: "plan", title: "Snorkelling at Mnemba Atoll", date: addDays(start, 3), time: "08:00", cost: 5000 });
  await item({ kind: "plan", title: "Fly home", date: addDays(start, 6), time: "15:20" });
  await item({ kind: "doc", title: "Abi's passport", category: "passport", expiresOn: addDays(start, 120), done: true });
  await item({ kind: "doc", title: "Sam's passport", category: "passport", expiresOn: addDays(start, 900), done: true });
  await item({ kind: "doc", title: "Tanzania e-visa", category: "visa", notes: "Apply online 2 weeks before" });
  await item({ kind: "doc", title: "Yellow fever certificate", category: "other", done: true });
  await item({ kind: "doc", title: "Travel insurance", category: "insurance" });
  const packed = (await db().select().from(s.tripItems).where(eq(s.tripItems.tripId, trip.id))).filter((i) => i.kind === "pack").slice(0, 4);
  for (const p of packed) await tv.setTripItemDone(userId, p.id, true);
  await tv.addTripExpense(userId, trip.id, { amount: 38000, currency: "ETB", date: addDays(today, -12), title: "Flights", paymentMethod: "card" });

  const past = await tv.createTrip(userId, TripSchema.parse({ title: "Easter in Lalibela", emoji: "⛪", destinationId: lalibela.id, startDate: addDays(today, -93), endDate: addDays(today, -90), travelers: 2, currency: "ETB", budget: 25000, shared: true }));
  for (const [amount, title, d] of [[9800, "Flights to Lalibela", -110], [7200, "Hotel, 3 nights", -93], [2500, "Church guide", -92], [3100, "Food and coffee", -91]] as const) await tv.addTripExpense(userId, past.id, { amount, currency: "ETB", date: addDays(today, d), title, paymentMethod: "mobile_money" });
  // Maya isn't in the household: she joined just this trip from an invite link, and paid for her own snorkelling.
  const [maya] = await db().select().from(s.users).where(eq(s.users.email, DEMO_FRIENDS[1]!.email));
  if (maya) {
    await tv.acceptTripInvite(maya.id, await tv.createTripInvite(userId, trip.id));
    await tv.addTripExpense(maya.id, trip.id, { amount: 5000, currency: "ETB", date: addDays(today, -3), title: "Snorkelling deposit", paymentMethod: "mobile_money" });
  }
}

/** Demo people for the Together screens. They share the demo password. */
const DEMO_FRIENDS = [
  { name: "Sam Rivera", email: "sam@goalflow.local" },
  { name: "Maya Chen", email: "maya@goalflow.local" },
  { name: "Leo Okafor", email: "leo@goalflow.local" },
];

async function seedTogether(userId: string, prefs: s.Preferences, today: string) {
  type Person = Awaited<ReturnType<typeof registerUser>> & { prefs: s.Preferences };
  const people: Person[] = [];
  for (const f of DEMO_FRIENDS) {
    await db().delete(s.users).where(eq(s.users.email, f.email));
    const u = await registerUser({ name: f.name, email: f.email, password: PASSWORD, timezone: TZ });
    await db().update(s.userPreferences).set({ onboarded: true }).where(eq(s.userPreferences.userId, u.id));
    people.push({ ...u, prefs: (await getPreferences(u.id))! });
  }
  const [sam, maya, leo] = people as [Person, Person, Person];
  const join = async (goal: { sent: { inviteId: string }[] }, who: Person[]) => {
    for (const [i, p] of who.entries()) await acceptInvite(p.id, { inviteId: goal.sent[i]!.inviteId });
  };

  // A couple: savings plus a daily routine they share.
  const home = await createTogetherGoal(
    userId,
    TogetherGoalSchema.parse({
      title: "Save for our first home",
      kind: "couple",
      category: "finances",
      icon: "home",
      color: "teal",
      purpose: "A place of our own by next spring.",
      startDate: addDays(today, -60),
      targetDate: addDays(today, 240),
      metricType: "numeric",
      unit: "$",
      startValue: 0,
      targetValue: 20000,
      milestones: [{ title: "Emergency fund in place", dueDate: addDays(today, 30) }, { title: "Halfway there", dueDate: addDays(today, 120) }],
      invites: [sam.email],
    }),
  );
  await join(home, [sam]);
  await recordSharedProgress(userId, home.goal.id, 4200, "Moved this month's savings");
  await recordSharedProgress(sam.id, home.goal.id, 5100, "Sold the old bike");
  const H = home.goal.id;
  const both = [userId, sam.id];
  const add = (actor: string, actorPrefs: s.Preferences, goalId: string, t: Record<string, unknown>) => createSharedTask(actor, actorPrefs, goalId, SharedTaskSchema.parse(t));
  await add(userId, prefs, H, { title: "Evening walk, no phones", assignees: both, jointMode: "all", date: addDays(today, -2), time: "19:30", durationMinutes: 30, repeat: "daily" });
  await add(userId, prefs, H, { title: "Book a viewing for the flat on Elm St", assignees: both, jointMode: "any", date: today, priority: "high" });
  await add(userId, prefs, H, { title: "Compare mortgage rates", assignees: [sam.id], date: addDays(today, 1) });
  await add(sam.id, sam.prefs, H, { title: "Move $300 to savings", assignees: [userId], date: today, time: "09:00", durationMinutes: 10 });
  await add(userId, prefs, H, { title: "Weekly money check-in", assignees: both, date: addDays(today, 3), time: "20:00", durationMinutes: 45, repeat: "weekly" });
  await add(sam.id, sam.prefs, H, { title: "Cancel unused subscriptions", assignees: [sam.id], date: "" });

  // Tick off the walk on the past days (both of you two days ago, only Sam yesterday).
  const materialize = async () => {
    for (const id of [userId, sam.id, maya.id, leo.id]) await materializeRecurring(id, localToInstant(addDays(today, -3), "00:00", TZ), localToInstant(addDays(today, 7), "00:00", TZ));
  };
  await materialize();
  const past = await db().select().from(s.tasks).where(eq(s.tasks.goalId, H));
  for (const t of past) {
    const day = t.scheduledStart ? t.scheduledStart.toISOString().slice(0, 10) : null;
    if (t.title.startsWith("Evening walk") && day && day < today && (day === addDays(today, -2) || t.userId === sam.id)) {
      await setSharedTaskDone(t.userId, t.userId === sam.id ? sam.prefs : prefs, t.id, true);
    }
  }

  // A little back-and-forth on the couple's feed.
  const [savings] = await db()
    .select()
    .from(s.goalActivities)
    .where(and(eq(s.goalActivities.goalId, H), eq(s.goalActivities.kind, "progress_updated"), eq(s.goalActivities.actorId, sam.id)));
  if (savings) {
    await toggleReaction(userId, savings.id, "🎉");
    await postComment(userId, H, { body: "Selling the bike was genius!", activityId: savings.id, isCheer: false });
  }
  await postComment(sam.id, H, { body: "Proud of us ❤️", activityId: null, isCheer: true });

  // Monthly objectives: one each this month, and a shared one last month that was hit.
  const month = today.slice(0, 7);
  const lastMonth = addDays(`${month}-01`, -1).slice(0, 7);
  const firstMs = await db().select().from(s.goalMilestones).where(eq(s.goalMilestones.goalId, H));
  const objective = (title: string, m: string, assigneeId: string | null, targetValue: number | null) =>
    addSharedMilestone(userId, H, SharedMilestoneSchema.parse({ kind: "objective", title, month: m, assigneeId: assigneeId ?? "", targetValue: targetValue ?? "" }));
  const hit = await objective("Save $1,000 together", lastMonth, null, 1000);
  await toggleSharedMilestone(sam.id, hit.id, true);
  await objective("Put $500 into savings", month, userId, 500);
  await objective("Sell the spare furniture", month, sam.id, 400);
  if (firstMs[0]) await toggleSharedMilestone(userId, firstMs[0].id, true);

  // Friends: a reading challenge.
  const books = await createTogetherGoal(
    userId,
    TogetherGoalSchema.parse({
      title: "Spring reading challenge",
      kind: "shared",
      category: "education",
      icon: "book",
      color: "violet",
      purpose: "Read more, talk about it on Sundays.",
      startDate: addDays(today, -14),
      targetDate: addDays(today, 76),
      metricType: "tasks",
      invites: [maya.email, leo.email],
    }),
  );
  await join(books, [maya, leo]);
  const B = books.goal.id;
  await add(userId, prefs, B, { title: "Read 20 pages", assignees: [userId, maya.id, leo.id], jointMode: "all", date: addDays(today, -1), time: "21:00", durationMinutes: 30, repeat: "daily" });
  await add(userId, prefs, B, { title: "Pick next month's book", assignees: [maya.id], date: addDays(today, 2) });
  await add(maya.id, maya.prefs, B, { title: "Write a short review of chapter 1-5", assignees: [maya.id], date: today });
  await add(userId, prefs, B, { title: "Host Sunday book chat", assignees: [leo.id], date: addDays(today, 4), time: "17:00", durationMinutes: 60 });
  await materialize();
  const reads = await db().select().from(s.tasks).where(eq(s.tasks.goalId, B));
  for (const t of reads) {
    if (t.title === "Read 20 pages" && t.scheduledStart && t.scheduledStart.toISOString().slice(0, 10) < today && t.userId !== leo.id) {
      const who = people.find((p) => p.id === t.userId);
      await setSharedTaskDone(t.userId, who ? who.prefs : prefs, t.id, true);
    }
  }

  // A finished goal for the history page.
  const run = await createTogetherGoal(
    userId,
    TogetherGoalSchema.parse({
      title: "Run a 5K together",
      kind: "shared",
      category: "fitness",
      icon: "dumbbell",
      color: "green",
      startDate: addDays(today, -90),
      targetDate: addDays(today, -10),
      metricType: "milestones",
      milestones: [{ title: "Run 3 km", dueDate: addDays(today, -45) }, { title: "Race day", dueDate: addDays(today, -12) }],
      invites: [leo.email],
    }),
  );
  await join(run, [leo]);
  for (const m of await db().select().from(s.goalMilestones).where(eq(s.goalMilestones.goalId, run.goal.id))) await toggleSharedMilestone(leo.id, m.id, true);
  const [done] = await db().select().from(s.goals).where(eq(s.goals.id, run.goal.id));
  await updateSharedGoal(userId, run.goal.id, SharedGoalSettingsSchema.parse({ ...done, targetValue: done!.targetValue ?? "", status: "completed" }));
  await db().update(s.goals).set({ completedAt: new Date(`${addDays(today, -12)}T18:00:00Z`) }).where(eq(s.goals.id, run.goal.id));
  await snapshotSharedGoals();

  // Spread the couple's progress history over the past weeks so the chart and forecast have a story.
  const snaps = await db().select().from(s.progressSnapshots).where(eq(s.progressSnapshots.goalId, H)).orderBy(s.progressSnapshots.capturedAt);
  const ago = (d: number) => new Date(`${addDays(today, -d)}T19:00:00Z`);
  for (const [i, snap] of snaps.entries()) {
    const daysBack = !snap.value ? 60 : snap.value === 4200 ? 40 : snap.value === 5100 && snap.source === "manual" ? 12 : Math.max(0, 5 - i);
    await db().update(s.progressSnapshots).set({ capturedAt: ago(daysBack) }).where(eq(s.progressSnapshots.id, snap.id));
  }
  const history = [
    [56, 0, 0],
    [49, 1500, 7.5],
    [33, 4400, 22],
    [26, 4600, 23],
    [19, 4900, 24.5],
  ] as const;
  for (const [d, value, pct] of history) {
    await db().insert(s.progressSnapshots).values({ userId, goalId: H, value, progressPct: pct, source: "auto", capturedAt: ago(d) });
  }
  // The shared objective was hit last month, not today.
  await db().update(s.goalMilestones).set({ completedAt: new Date(`${lastMonth}-26T18:00:00Z`) }).where(eq(s.goalMilestones.id, hit.id));
}

main().catch(async (err) => {
  console.error(err);
  await closeDb();
  process.exit(1);
});
