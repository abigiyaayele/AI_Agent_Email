# Testing GoalFlow

| Suite | Command | What it covers |
| --- | --- | --- |
| Type check | `npm run typecheck` | Strict TypeScript across app, scripts and tests |
| Unit | `npm run test:unit` | Pure domain logic: progress (incl. inverse goals and milestone weights), pace and forecasts, estimation, scheduling and overlap detection, rebalancing, recurrence, DST-safe periods, timer math, reminders, reviews, the smart goal breakdown (count-only, pages, time and both; calendar months, leap years, preferred days, custom start and completion dates, recalculation from progress, impossible schedules, amounts and goals that go down), habit streaks and consistency, task progress and trends |
| Integration | `npm run test:integration` | Services against a real PostgreSQL database: auth and rate limiting, data export and account deletion, goal hierarchy rules, progress roll-up, guided plans, planned books (explicit finishing, pages from finished tasks, roll-up to every level, recalculating without losing done work), task scheduling conflicts, status transitions and dependencies, carry-over history, recurring task generation, focus timer (pause/resume, parallel-timer protection, corrections), timesheets across midnight, notes search/conflicts, exactly-once reminder delivery across DST, reviews and AI summaries (with a fake AI provider), assistant validation, analytics, habits and check-ins, progress overview, shared goals (every role and capability, invitation expiry, reuse, revocation and wrong-account use, couple limits, concurrent progress, ownership hand-over, database guards and row-level security), shared tasks (assignment permissions, joint "all" and "any" completion and credit, repeating copies for everyone, reassigning and stopping repeats, private task names on the board), collaboration (feed events and undo, comments, cheers and reactions with their notifications, deletion rights, private task names in the feed, contributions and streaks, the couples page, and the read-only MCP shared goals tool), advanced progress (monthly objectives and who may tick them, the Milestones tab read model, notification choices, mute, quiet hours, the daily cap, once-a-day summaries, idempotent daily snapshots and goal history), Lifestyle integrations (joining one trip by link without the household, leaving and removal, chores tracked as habits, calendar items, period summaries that create nothing, and assistant proposals for expenses, chores and shopping that apply only on accept), and cross-user isolation |
| End-to-end | `npm run test:e2e` | Playwright in a desktop (1366×900), a tablet (768×1024, touch) and a mobile (Pixel 7) browser: sign up / sign out / sign in, planning a day with overlap protection and the daily summary, calendar, focus timer surviving a reload, note autosave and search, reminders, creating a couples goal and joining it from an invitation or a link, money (expense, budget, bill) and household (chores, shopping list to expense, inventory restock) and travel (destination, trip plan, packing, expense, trip invite link, trip on the calendar) flows, plus an axe accessibility scan and a no-horizontal-scroll check on every main page |
| All but e2e | `npm test` | Unit + integration |

## Databases

Integration tests run against `TEST_DATABASE_URL`
(default `postgres://goalflow:goalflow@localhost:5432/goalflow_test`). They migrate it and truncate
all tables before each test, so **never point it at real data**.

```bash
createdb goalflow_test -O goalflow
npm test
```

## End-to-end tests

The e2e suite drives a production build:

```bash
npm run build
DATABASE_URL=postgres://goalflow:goalflow@localhost:5432/goalflow npm run test:e2e
```

Playwright starts `next start` on port 3100 (or reuses a server already running there). Each
run creates fresh accounts (one per device project) and clears the sign-up rate limiter first,
so repeated runs are fine. Use a development database, not production.

If your environment ships its own Chromium, set `PW_CHROMIUM_PATH` to its executable.

## AI in tests

No test calls a real AI service. Tests inject a fake provider with `setAiProviderForTesting`, which
lets them check both that valid AI output is used and that invalid or failed output falls back to
the built-in rules.
