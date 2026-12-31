# GoalFlow architecture

GoalFlow is a single Next.js (App Router) application with a PostgreSQL database. It runs as one
Node.js process (plus an optional worker for reminders) and can be hosted anywhere Node runs.

```
Browser (React, PWA)
   │  server actions / route handlers (same origin, httpOnly session cookie)
   ▼
Next.js server ── src/app            pages, layouts, route handlers (UI + HTTP edge)
   │              src/server/actions  "use server" actions: auth check → Zod validation → service call
   │              src/server/services business operations, transactions, authorization by user id
   │              src/server/ai       AI provider adapter (Anthropic or built-in rules)
   │              src/server/notifications  push (Web Push/VAPID) and email adapters
   ▼
PostgreSQL ────── drizzle/            versioned SQL migrations (schema, triggers, RLS)
   ▲
Worker / cron ─── scripts/worker.ts, /api/cron/reminders   reminder dispatch, shared-goal summaries
```

## Layers

| Layer | Location | Rules |
| --- | --- | --- |
| Domain logic | `src/lib/domain/*` | Pure TypeScript, no I/O. Progress, pace, scheduling, recurrence, timer math, reviews, plan breakdown. Unit tested. Shared by server and client so calculations are never duplicated. |
| Validation | `src/lib/validation/*` | Zod schemas for every mutating input. Used on the server; forms reuse field names. |
| Data access | `src/server/db/*` | Drizzle schema (`schema.ts`) and pooled client. |
| Services | `src/server/services/*` | Every function takes the authenticated `userId` and scopes every query by it. Multi-row changes run in transactions. Writes an audit trail. |
| Auth | `src/server/auth/*` | Email + password (bcrypt), opaque random session tokens (only SHA-256 hashes stored), httpOnly `SameSite=Lax` cookies, sliding 30-day expiry, Postgres-backed rate limiting. |
| Actions / API | `src/server/actions/*`, `src/app/api/*` | Resolve the user from the session (never from the client), validate, call services, revalidate. |
| UI | `src/app/(app)/*`, `src/components/*` | Server components fetch data; client components only where interaction needs it (timer, drag and drop, forms, charts). |

## Why not Supabase Auth?

The spec suggests Supabase for Postgres and auth. GoalFlow uses **plain PostgreSQL** (Supabase
works as the database: paste its connection string) with **built-in session auth**. Trade-offs:

- + Runs locally and in CI with any Postgres, no vendor emulator; tests exercise the real auth code.
- + Hosting, database and auth providers can change independently.
- − No social login or magic links out of the box (can be added in `src/server/auth`).
- RLS is still enabled on every table (see `drizzle/0001_guards_and_rls.sql`). On Supabase this
  blocks the auto-generated Data API from exposing rows; any connection that sets
  `app.user_id` only sees that user's rows. The app server's own role scopes queries itself and
  integration tests verify isolation.

## Key design decisions

- **Goal hierarchy**: one `goals` table with `level` (year → half → quarter → month → week) and an
  explicit `parent_id`. The service validates levels, date windows and cycles; a database trigger
  rejects cycles and cross-user parents as a second line of defence.
- **Progress**: explicit per-goal `metric_type` — measured value (supports lower-is-better),
  weighted milestones, weighted roll-up from children, or linked tasks weighted by effort. Every
  number carries a plain-language explanation and an "assumption" flag.
- **Time**: instants are `timestamptz` (UTC); calendar dates are `date`. All period math runs in the
  user's IANA time zone with Luxon, so DST days are 23/25 hours and recurring reminders keep their
  wall-clock time.
- **Timer**: state is stored as timestamps (`started_at`, `paused_at`, `paused_ms`, `ended_at`),
  so refreshes, closed tabs and device switches never lose time. A row lock prevents accidental
  parallel timers.
- **Reminders**: each reminder stores its `next_fire_at`. The dispatcher claims due rows with
  `FOR UPDATE SKIP LOCKED` and inserts notifications with a unique `fire_key`
  (`reminder id + occurrence time`), so retries and concurrent workers never duplicate.
- **AI**: an adapter interface with an Anthropic implementation and a deterministic rules
  implementation. Outputs are validated with Zod and checked (dates in range, durations sane,
  parent links valid) before anything is shown; nothing is saved without explicit approval.
- **Suggestions**: every proposal from the planner or the AI is stored in `ai_suggestions` as
  `pending`. Creating one never touches goals or tasks. Only a person's Accept (on the
  Suggestions page or the plan wizard's Approve) runs the normal service in one transaction,
  marks the row `accepted` and records what it created. A row lock makes a double click safe.
  This is the approval step that future AI tools (including MCP) must go through.
- **MCP endpoint and chat** (`/api/mcp`, `src/server/mcp/`): GoalFlow's tools are served over
  MCP (Streamable HTTP, SDK v2). Every request needs a bearer token, which is checked against
  `mcp_tokens` (SHA-256 hash, expiry, revocation, scopes `goalflow.read` / `goalflow.propose`) on
  every call; tools run as the token's owner only. Read tools: `get_today`, `list_tasks`,
  `get_task`, `list_habits`, `list_goals`, `get_goal`, `get_calendar`, `get_period_review`,
  `list_suggestions`, `get_assistant_brief`, `list_shared_goals`. The only "write" tool, `propose_tasks`, saves a
  pending `tasks` suggestion with overlap warnings and creates nothing. Task notes, note bodies
  and journal text are never returned. The chat page (`/chat`) issues a 5-minute token per reply,
  connects an MCP client to the same gate and handler (dispatched in-process, so previews work),
  and revokes the token when the reply is done. The model (Claude via the tool runner, model
  `AI_CHAT_MODEL` → `AI_MODEL` → `claude-opus-5-5`) receives only that MCP client. Without an
  API key a rule-based assistant answers through the same MCP tools. Accepting a task proposal
  inserts every task in one transaction and fails as a whole on a schedule overlap.
- **Planner and coach** (`src/server/mcp/planning-tools.ts`): `propose_day_plan`,
  `propose_reschedule` and `propose_habit_checkin` save `day_plan`, `reschedule` and
  `habit_checkin` suggestions. Called without details they draft GoalFlow's own plan (free slots
  in working hours by priority; overloaded days via the rebalance logic). Every move is checked
  for deadlines, overlaps and capacity, and records the task's start and deadline at proposal
  time: accepting refuses a move if the task changed since, and applies all moves or none. MCP
  prompts `plan_my_day`, `weekly_review` and `rebalance` match the chat's quick buttons.
- **Outside apps (OAuth 2.1)** (`src/server/oauth/`, `/oauth/*`, `/.well-known/*`): Claude,
  Claude Code and other MCP clients connect to `/api/mcp` after the person approves them, following
  the MCP authorization spec (2026-07-28). A 401 from `/api/mcp` names the protected resource
  metadata (RFC 9728), which points at GoalFlow's own authorization server metadata (RFC 8414).
  Apps identify themselves with a Client ID Metadata Document (fetched over https only, never from
  private addresses, size and time capped, cached per Cache-Control) or, for older clients, dynamic
  registration (shown as "not verified"). Public clients only, PKCE S256 required, redirect URIs
  matched exactly (loopback on any port), `iss` in the response (RFC 9207), tokens bound to the
  `/api/mcp` resource (RFC 8707). The approval page shows the app, where the person is sent back,
  a warning for loopback-only apps, and lets them leave out "suggest changes". Codes live two
  minutes and work once (a reused code revokes the connection). Access tokens are `mcp_tokens`
  rows linked to an `oauth_grants` row and live one hour; refresh tokens rotate on every use and a
  refresh token that comes back later revokes the connection. Settings → Connected apps lists each
  grant with its last use; Remove revokes the grant and every token at once. Apps get exactly the
  same tools and propose-then-approve rule as the in-app chat. Security review notes: metadata is
  fetched with a DNS-pinned lookup (the checked address is the connected address); request errors
  are redirected only to apps with a published metadata document, never to self-registered ones
  (no open redirect); refresh requires the app's client_id; the sign-in `next` path refuses
  `//` and backslashes; the approval page is rate limited per person. The issuer and token
  audience come from `APP_URL`, falling back to Vercel's production domain when it is unset.
- **AI privacy and limits**: journal and note text reaches the AI (review summaries,
  `get_period_review`) only when the person turns on `ai_share_journal` in Settings. AI chat
  replies are capped per person per day (`AI_DAILY_MESSAGE_LIMIT`, default 50); after that the
  built-in assistant answers.
- **AI switch** (`user_preferences.ai_enabled`, Settings → AI assistant): one switch that pauses the
  AI for a person at once. Off: Claude is never called for them (chat, Ask panel, review summaries,
  plan refinement and recovery advice use the built-in rules), `/api/mcp` answers 403
  `access_denied` to every token except the built-in assistant's (`goalflow-chat-rules`,
  `goalflow-routine-rules`, never an OAuth grant), and routines stop. The check reads the database
  on every MCP request, so it also stops an outside app or a reply that is already running. Nothing
  is deleted and connected apps stay connected.
- **AI routines** (`src/server/services/ai-routines.ts`, `lib/domain/ai-routines.ts`, migration
  `0023_ai_switch_and_routines.sql`): the morning plan (every day from `daily_plan_time`, for up to
  four hours) and the weekly check-in (on `weekly_review_day` from `daily_review_time`). The person
  turns each one on once in Settings (`ai_morning_plan`, `ai_weekly_checkin`). The worker, the
  in-process scheduler and `/api/cron/reminders` call `runDueAiRoutines()`; a run is claimed in
  `ai_routine_runs` with a unique (person, routine, local date) key, so parallel schedulers never
  run it twice. Each run re-reads the person's settings, then sends the same prompt as the chat's
  "Plan my day" or "Weekly check-in" button through `sendChatMessage` with its own short-lived MCP
  token (`goalflow-routine`, revoked when the run ends). So it passes the same gate, tools and
  propose-then-approve rule as the chat, counts toward the daily AI limit, and uses the built-in
  assistant without an AI key. The result is a new conversation and a notification linking to it;
  plans wait as suggestions until Accept. Settings also has "Run now" and the last runs. Runs left
  "running" for 30 minutes are marked failed. A timer is enough here; no workflow engine is needed.
- **Password reset**: single-use links that expire after one hour. Only a SHA-256 hash of the
  token is stored; a new request replaces older links; a successful reset signs out every
  session. Unknown emails get the same answer as known ones. Needs `EMAIL_PROVIDER`.

- **Shared and couple goals** (`src/server/services/shared-goals.ts`, `/together`, migration
  `0009_shared_goals.sql`): a shared goal is an ordinary `goals` row with `kind` = `shared` or
  `couple`; its `user_id` is always the owner. `goal_participants` holds everyone in it with a role
  (owner, admin, member) and a status (active, left, removed; rows are kept so work stays
  attributed). Every read and write goes through `requireGoalAccess(userId, goalId, capability)`,
  which answers "Goal not found" to anyone who is not an active participant (the same answer as for
  a goal that does not exist), then checks the role against the table in
  `src/lib/domain/shared-goals.ts`. A shared goal's tasks are normal `tasks` rows owned by whoever
  does them, so they appear in that person's My Day, calendar, timer and reminders; a database
  trigger refuses a task linked to a goal its person neither owns nor takes part in. Shared goals
  stay top-level (no parent, no child goals: checks and a trigger enforce it) and are left out of
  the personal goal forest, so the hierarchy, reviews and AI tools only see personal goals.
  Invitations (`goal_invitations`) store only a SHA-256 hash of a 32-byte token. Direct invites
  name one person (an account or an email), work once and expire after 7 days; link invites admit
  any signed-in person as a member, up to `max_uses`, and can be withdrawn; someone who was removed
  cannot come back through a link. Couple goals hold two people. Invites are rate limited (30 a day
  per person), and finding people is limited to those you already share a goal with, so nobody can
  probe which emails have accounts. Settings edits use an optimistic `version`; progress updates,
  joins, removals and ownership changes lock the goal row. Deleting an account hands each shared
  goal it owns to the longest-standing admin, then member. Participants can read shared rows under
  RLS through `goalflow_is_participant()`.
- **Shared tasks** (`src/server/services/shared-tasks.ts`, the goal's Tasks tab, migration
  `0012_shared_tasks.sql`): tasks in a shared goal stay ordinary rows owned by the person doing
  them. `assigned_by` records who gave it to them; owners and admins can assign (both partners in a
  couple goal), and everyone can add tasks for themselves. A joint task is one row per person
  sharing a `joint_id` and a `joint_mode`: `all` is done when everyone has ticked their own copy,
  `any` is done when one person does it, and `syncJointSiblings` (called from every status change
  in `tasks.ts`) mirrors that copy's status onto the others for the same occurrence, setting
  `completed_by` so contributions count only what each person finished. Repeating shared tasks get
  one recurring rule per person, all in the creator's time zone, so joint occurrences line up; the
  board creates each window's copies for everyone before reading. Day and week views group by
  person and respect the goal's visibility: with private task names, members see their own and
  joint tasks, but totals still count everyone. Only the person doing a task can tick it off; the
  doer, the assigner, or an owner or admin can edit, move or delete it.
- **Collaboration** (`src/server/services/collaboration.ts`, `activity-log.ts`, the goal's Activity
  tab and `/together/couple`, migration `0013_collaboration.sql`): `goal_activities` records what
  happens in a shared goal (tasks added and finished, progress, milestones, joins, leaving, goal
  completed) in the same transaction as the change; `activity-log.ts` has no service imports so
  any service can call it, and undoing a change (reopening a task, unticking a milestone) deletes
  its event instead of adding noise. `goal_comments` are comments on an event or, without one,
  posts and cheers on the feed (max 1,000 characters, 60 an hour per person); `goal_reactions` use a
  fixed set of six emoji. Comments notify the event's person; posts and cheers notify everyone else
  in the goal; reactions notify once per person and emoji. Contributions credit each finished task
  to whoever did it (`completed_by` for joint "one of us" tasks) and sum progress added from the
  feed's events. The couples page shows the other person in your couple goals (one partner per
  person, so no separate partnership table). With private task names, members see "finished a task"
  for other people's tasks in the feed too. MCP gains a read-only `list_shared_goals` tool that
  returns titles and overall progress only.
- **Advanced progress and notifications** (`goal-progress.ts`, `collab-notify.ts`, the goal's
  Milestones tab, `/together/history`, migration `0014_progress_notifications.sql`): milestones gain
  a kind (`objective` = a target for one month, with `period_start`/`period_end`), an optional
  assignee, a target amount and `completed_by`. Anyone can tick a shared milestone; one assigned to
  a person can be ticked by them, an owner or an admin. The tab shows a timeline, objectives by
  month (progress from tasks linked to them), progress against an even pace, and a forecast from
  the last four weeks of snapshots (`lib/domain/milestones.ts`). A daily automatic snapshot per
  active shared goal fills in the chart; it is idempotent (advisory lock plus a "not exists" check).
  Goal templates are code-defined data (`lib/domain/goal-templates.ts`, nine of them) that prefill
  the New goal flow; nothing is saved until the person finishes it. History lists completed and
  abandoned shared goals with their final numbers.
  Every shared-goal notification goes through `collab-notify.ts`: per event kind and person,
  "right away", "daily summary" or "off" (`notification_preferences`, defaults in
  `COLLAB_DEFAULTS`); a muted goal (`goal_participants.muted`) sends nothing; after 10 instant ones
  in 24 hours the rest go to the summary; push and email wait for the end of the person's sleep
  window (`notifications.push_after`). Milestones, finished goals and finished tasks are fanned out
  inside the activity's transaction; their pushes go out after the response (`after()`) or on the
  next scheduler run. Summary items (`collab_digest_items`) are sent once a day after the person's
  evening review time, as one notification whose fire key carries the local date. The worker, the
  in-process scheduler and `/api/cron/reminders` all run `runCollabJobs()` (held pushes, summaries,
  snapshots).

- **Lifestyle: Money & Budgeting** (`src/server/services/money.ts`, `/lifestyle/money/*`, migration
  `0019_money.sql`): `money_settings` (main currency, exchange rates into it, monthly income, budget
  method, carry-over), `money_categories` (starter set created on first use; income or expense; needs,
  wants or savings bucket), `money_transactions` (amounts are `numeric(14,2)`, each in its own currency;
  totals convert with the person's rates and list unconverted currencies separately), `money_budgets`
  (a category's limit from a month on; later months reuse the latest earlier row), `savings_goals` and
  `bills`. Repeats for bills (and later chores and shopping) use `lib/domain/repeat.ts`: every N days,
  weeks, months or years on calendar dates, with weekdays, a day of the month and an end date. Paying a
  bill records an expense and moves `next_due` on; bill reminders run with the shared-goal jobs and
  are deduplicated by fire key (`bill:<id>:<due date>`), as are budget alerts
  (`budget:<category>:<month>:near|over`). A savings goal can keep a measured yearly "finances" goal in
  the hierarchy in step with its saved amount. Every table is scoped by `user_id` with RLS.

- **Lifestyle: Household** (`src/server/services/household.ts`, `/lifestyle/household/*`, migration
  `0020_household.sql`): a household is shared, so its rows hang off `household_id` instead of
  `user_id`. `households` (name, size, currency, monthly budget in total and per area),
  `household_members` (people with an account, or names only for children and helpers; one active
  household per account), `household_invites` (a SHA-256 of a random token, 5 uses, 7 days),
  `chores` (any repeat from `lib/domain/repeat.ts`, or once; `next_due` moves on when it's done or
  skipped, and a late chore jumps to its next date after today), `chore_logs` (who did which due date),
  `shopping_lists` (a list for a trip, or a template that makes a fresh list three days before each
  date, once per template and date), `shopping_items` and `inventory_items` (minimum quantity and a
  usual buying interval). Every service call resolves the person's household first and filters by
  it; RLS policies use `goalflow_in_household(household_id)`, a SECURITY DEFINER function, so a
  member sees exactly their household's rows. Finishing a list claims it with a conditional update
  (no double finish), tops up inventory by link or by name, can record one expense in the finisher's
  own Money & Budgeting, and sends a monthly over-budget alert per area (`hh-budget:...`).
  `runHouseholdJobs` runs with the shared-goal jobs: lists from templates, chore reminders on the day
  (`chore:<id>:<date>:<user>`) and low-stock alerts (`stock:<id>:<last bought>:<user>`). My Day shows
  the chores due, yours first; the data export includes the household.

- **Lifestyle: Travel** (`src/server/services/travel.ts`, `/lifestyle/travel/*`, migration
  `0021_travel.sql`): `travel_destinations` (dream, planning, booked or visited; a photo link, best
  time, rough cost, an optional savings goal), `trips` (dates, travellers, currency, budget, an
  optional savings goal, cancelled) and `trip_items` (one table for the day-by-day plan, bookings,
  packing and documents, by `kind`). Both are owned by one person and can be shared with their
  household (`household_id`); RLS allows the owner or a household member, and `trip_items` follow
  their trip through `goalflow_can_see_trip()`. Only the owner can unshare or delete. Trip expenses are
  ordinary `money_transactions` with a `trip_id`, in each person's own Travel category; a trip's
  spending adds up everyone's linked expenses in the trip currency using the viewer's exchange rates
  (currencies without a rate are listed separately). A trip that has ended marks its destination
  visited. `runTravelJobs` (with the shared-goal jobs) reminds a week and a day before a trip
  (`trip:<id>:<days>:<user>`), naming documents that expire too soon (passports need six months after
  the return). My Day shows a trip within a week with that day's plans.

- **Lifestyle integrations** (migration `0022_trip_friends_and_chore_habits.sql`):
  - *Travel friends:* `trip_members` and `trip_invites` (token hash, 10 uses, 14 days). A trip is
    visible to its owner, its household (if shared) or a member; RLS uses `goalflow_on_trip()` and
    `goalflow_can_see_trip()`. Friends plan the trip and add their own expenses; only the planner
    deletes it or removes friends. Leaving unlinks the friend's expenses but keeps them in their Money.
    Reminders go to everyone on the trip.
  - *Chores as habits:* `habits.chore_id`. `trackChoreAsHabit` makes a habit for a daily or weekly
    chore; `completeChore` checks it in for the person who did it, `undoChore` takes it back.
  - *Calendar:* `services/lifestyle.ts` `lifestyleCalendar()` returns my and unassigned chores, bills
    due, trip days and dated trip plans as read-only `lifestyle` calendar items that link to where
    they're managed. They never count as overlaps.
  - *Analytics and reviews:* `lifestyleSummary()` (money totals and top categories, chores done and by
    whom, days away and trip spending) feeds `LifestyleProgress` on Analytics and the planning &
    review pages, and the review summary (totals only are sent to the AI, never titles or notes).
    It creates nothing: Money is not set up just by looking.
  - *Assistant:* MCP read tools `get_money_summary`, `get_household`, `get_travel` and propose tools
    `propose_expense`, `propose_chore`, `propose_shopping_items`, and for bigger plans `propose_budget`
    (income split and this month's limits), `propose_savings_goal`, `propose_chore_schedule` (presets
    spread over the week and shared with `fairSplit`), `propose_grocery_list` (`GROCERY_STAPLES`
    scaled by household size and weeks, plus low stock) and `propose_trip` (destination, dates,
    packing and a day-by-day plan) (`mcp/lifestyle-tools.ts`). Proposals
    are `ai_suggestions` of kind `lifestyle` and run only on accept (`lifestyle-suggestions.ts`). The
    built-in rules engine understands the same requests in plain language.

## Data model

See `src/server/db/schema.ts`. Tables: users, sessions, rate_limits, user_preferences, schedules,
recurring_rules, goals, goal_milestones, progress_snapshots, tasks, task_dependencies,
task_checklist_items, work_sessions, reminders, notifications, push_subscriptions, notes, tags,
note_tags, review_reports, habits, habit_checkins, password_reset_tokens, ai_suggestions,
audit_events, goal_participants, goal_invitations, goal_activities, goal_comments, goal_reactions,
notification_preferences, collab_digest_items.
