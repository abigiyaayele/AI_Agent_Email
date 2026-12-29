# GoalFlow

A personal operating system for turning long-term ambitions into daily action: yearly goals broken
down into six-month, quarterly, monthly and weekly targets, daily tasks with scheduling and
conflict detection, a focus timer, reminders, notes, period reviews, analytics and an optional AI
planning assistant.

## Quick start

Requirements: Node.js 20.9+ and PostgreSQL 14+ (local, Docker, or Supabase).

```bash
cd goalflow
npm install
cp .env.example .env          # set DATABASE_URL at minimum
npm run db:migrate
npm run dev                   # http://localhost:3002
```

Create a database locally if needed:

```bash
createuser goalflow --pwprompt && createdb goalflow -O goalflow
# or: docker run -d -p 5432:5432 -e POSTGRES_USER=goalflow -e POSTGRES_PASSWORD=goalflow postgres:16
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js dev server, production build, production server |
| `npm run db:migrate` | Apply SQL migrations in `drizzle/` |
| `npm run db:generate` | Generate a new migration after editing `src/server/db/schema.ts` |
| `npm run typecheck` | TypeScript strict type check |
| `npm test` | Unit + integration tests (integration uses `TEST_DATABASE_URL`, default `goalflow_test`) |
| `npm run test:e2e` | Playwright end-to-end tests (desktop + mobile viewports) |
| `npm run db:seed` | Create a demo account (`demo@goalflow.local` / `goalflow-demo-password`) with sample data |
| `npm run worker` | Standalone reminder worker (one of the reminder delivery options) |

## Features

- **Goals:** year → six months → quarter → month → week, with progress, pace and "expected by today".
- **Together (shared and couples goals):** a guided four-step goal flow, goals with a partner or
  with friends and family, invitations by email or by link (with the device share sheet), owner,
  admin and member roles, everyone's part of the progress, and milestones anyone can tick off.
  Shared tasks: give tasks to each other, joint tasks ("each of us" or "one of us"), repeating
  daily or weekly tasks, and day and week views of who did what. An activity feed with comments,
  quick cheers and reactions, each person's contributions with streaks and a weekly chart, and an
  "Us" page that shows you and your partner side by side. A Milestones tab with a timeline,
  monthly objectives for one person or everyone, progress against the plan and a forecast; nine
  goal templates; a history of finished goals; and notification choices per kind of event (right
  away, a daily summary or off), quiet hours and muting a goal.
- **Tasks:** statuses, priorities, dependencies, recurrence, estimates; list, board, calendar
  (day/week/month with drag and drop) and timeline views. Overlaps are blocked unless you choose
  "Schedule anyway". Unfinished work is carried over with its history, never deleted.
- **Workload:** daily capacity from your working hours, overload detection and a proposed
  rebalanced schedule you approve move by move. Critical deadlines are never moved automatically.
- **Focus timer:** survives refresh, Pomodoro mode, manual entries, audited corrections and
  timesheets with CSV export.
- **Reminders:** stored in the database, snooze and dismiss, time zone and DST safe, deduplicated.
  In-app notifications work whenever a tab is open; push and background delivery need the cron
  route or worker (see the deployment guide).
- **Notes and journal:** autosave with draft recovery, tags, favorites, full-text search, links to
  goals and tasks.
- **Reviews:** daily, weekly, monthly, quarterly, half-year and yearly reviews with reflections and a
  done / undone / time summary. The summary uses AI when `ANTHROPIC_API_KEY` is set and a built-in
  summary otherwise.
- **Analytics and assistant:** focus vs. plan, completion trend, estimate accuracy, goal history
  with drill-down; a rules-based assistant that always works, plus optional AI advice whose
  suggestions are validated and applied only after you approve them.
- **Lifestyle → Money & Budgeting:** income and expenses in ETB, USD and other currencies (your own
  exchange rates), customisable categories, day/week/month/year views with filters and "where most of
  it went"; monthly category limits with 50/30/20, 70/20/10, 60/20/20 or your own split, optional
  carry-over and alerts at 80% and over; savings goals with a monthly plan that can join the Goal
  Hierarchy; recurring bills on any schedule (every N days, weeks, months or years) with reminders,
  "mark paid" and a My Day card.
- **Lifestyle → Household:** a home shared by invite link with a partner, family or roommates (plus
  people without an account, such as children). Chores from 18 common presets or your own, on any
  schedule, with assignees, reminders, skip and undo, a week view, progress and a fair split by
  minutes; shopping lists with prices, repeating lists that make themselves, and "finish shopping"
  that tops up the inventory and can record the expense in Money & Budgeting; an inventory with
  minimums and low-stock alerts; household spending by week, month and year against area budgets.
  Today's chores show on My Day.
- **Lifestyle → Travel:** dream destinations as picture cards (dream, planning, booked, visited)
  with the best time to go and a rough cost; trips with a day-by-day plan, bookings, a packing list
  and documents with expiry checks; a trip budget that planned costs and real expenses (recorded in
  Money & Budgeting under Travel, in any currency) count against; savings goals for a place or trip;
  sharing with your household; reminders a week and a day before, and the trip on My Day.
  Invite friends to a single trip by link, without them joining your household.
- **Lifestyle everywhere:** chores (yours and anyone's), bills due and trip days and plans on the
  calendar's day, week and month views; any daily or weekly chore can be tracked as a habit, so
  ticking it off builds a streak; Analytics and every planning & review page show money in and
  out, chores done and travel for the period, and review summaries mention them.
- **Lifestyle assistant:** the chat (with or without an AI key) answers "how's my budget?", "what
  chores are due?", "who should do which chores?" and "how ready is my trip?", and turns "I spent
  250 birr on lunch", "add milk and eggs to the shopping list" or "add chore take out the trash
  every Monday" into suggestions you accept or dismiss. Bigger plans work the same way: "create a
  monthly budget based on my 30,000 ETB salary", "help me save 180,000 birr for a new MacBook by
  June", "create a weekly cleaning schedule", "make a grocery list for two weeks" and "plan a
  five-day trip to Zanzibar". The same tools are on the MCP server.
- **Account:** sessions with rate limiting, every query scoped to the signed-in user, JSON export
  and account deletion. Installable as a PWA with an offline page.

## Documentation

- [Setup](docs/SETUP.md): local install, environment variables, demo data
- [Testing](docs/TESTING.md): unit, integration and end-to-end tests
- [Deployment](docs/DEPLOYMENT.md): hosting, reminders in production, security checklist, backups
- [Architecture](docs/ARCHITECTURE.md): how the pieces fit together
