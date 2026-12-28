# Deploying GoalFlow

GoalFlow is one Next.js app plus PostgreSQL. Reminders need *something* to run the dispatcher
periodically; pick the option that matches your host.

## Option A: Vercel (or Netlify) + managed Postgres

1. Create a Postgres database (Supabase, Neon, Vercel Postgres…). Copy its connection string.
2. Import the repository, set the project root to `goalflow/`.
3. Add environment variables from `.env.example` (at least `DATABASE_URL`, `APP_URL`,
   `CRON_SECRET`). Leave `INPROCESS_SCHEDULER` unset: serverless functions don't stay running.
4. Run migrations once from your machine (or a CI step) against the production database:
   `DATABASE_URL=… npm run db:migrate`.
5. Schedule reminder dispatch every minute (or every few minutes on free plans):
   - Vercel Cron, GitHub Actions or any cron service calling
     `curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://YOUR_APP/api/cron/reminders`

### Keep the app next to its database

Every page makes a few database round trips, so the distance between the app's servers and the
database matters more than anything else for speed. On Vercel, open **Project → Settings →
Functions → Function Region** and pick the region closest to your database (for Neon, the
region shown on the project dashboard; for Supabase, under **Project Settings → General**). An app in Washington talking to a database in
Frankfurt adds roughly 90 ms to *every* round trip; in the same region it is 1–2 ms.

Use the database's **pooled** connection string for `DATABASE_URL`, so short-lived functions
reuse pooled connections instead of opening new ones: on Neon, the one whose host name contains
`-pooler`; on Supabase, the transaction pooler (port 6543). GoalFlow recognises both and then opens
up to 20 connections per server instead of 10, so busy pages like the dashboard run all their
queries at once (`DATABASE_POOL_MAX` overrides this). On Supabase, keep using the session pooler
or direct string (port 5432) when you run `npm run db:migrate`.

## Option B: A single server or container (VPS, Railway, Fly.io, Render)

```bash
npm ci
npm run build
npm run db:migrate
INPROCESS_SCHEDULER=true npm run start
```

With `INPROCESS_SCHEDULER=true` the web process dispatches reminders itself. If you run several
web instances, leave it off and run exactly one `npm run worker` process instead (running more is
safe, just unnecessary: reminders are claimed with row locks and de-duplicated by a unique key).

A `Dockerfile` and `docker-compose.yml` are included:

```bash
docker compose up -d --build                 # app on :3002, Postgres on a volume
docker compose exec app npm run db:migrate
```

Put HTTPS in front (Caddy, nginx, or your platform's proxy). Push notifications and installing
the PWA both require HTTPS.

## Optional services

- **Push notifications**: generate VAPID keys (`npx web-push generate-vapid-keys`), set the three
  `VAPID` variables, then each user turns on push per device in Settings. Browsers can still
  delay notifications when a device sleeps; every notification is also kept in the in-app inbox.
- **Email reminders**: set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and a verified `EMAIL_FROM`.
- **AI**: set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`. The key is only read on the server.
  Each user is limited to 30 AI requests per hour.

## Security checklist

- Serve only over HTTPS; session cookies are `Secure` in production.
- Keep `.env` and platform secrets out of the repository; rotate `CRON_SECRET` if it leaks.
- Use a database role that owns only the GoalFlow schema. Row-level security is enabled on all
  tables; on Supabase this also keeps the auto-generated Data API from exposing rows.
- Security headers (frame denial, no sniffing, strict referrer, a locked-down Permissions-Policy) are set in
  `next.config.ts`.

## Monitoring

**Health check.** `GET /api/health` answers 200 when everything is fine and 503 otherwise, with
the state of each check and nothing else (no counts, no user data):

```json
{ "ok": true, "database": "up", "checks": { "database": "ok", "migrations": "ok", "reminders": "ok" } }
```

- `database`: the app can reach Postgres.
- `migrations`: the database has every migration this build ships. A deploy that skipped
  `npm run db:migrate` shows up here.
- `reminders`: no reminder has been due for more than 20 minutes without being sent, which
  means the cron, worker or in-process scheduler has stopped.

`/api/health?check=database` checks only the database, for a container liveness probe.

**Uptime check.** `.github/workflows/uptime.yml` calls the health check every 10 minutes from
GitHub Actions. To turn it on, add a repository variable (Settings → Secrets and variables →
Actions → Variables) `HEALTHCHECK_URL` = `https://YOUR_APP/api/health`. GitHub emails you when a
scheduled run fails. GitHub can start scheduled runs a few minutes late, and turns schedules off in
a public repository after 60 days without commits (it emails first; re-enable under Actions). For
checks from several regions or by SMS, point a service such as UptimeRobot or Better Stack at the
same URL instead.

**Errors.** Every uncaught error in a page, route, server action, the reminder cron, the worker or
the in-process scheduler is logged as one JSON line with `"level":"error"`, the route, a short
stack and the release. Query strings, request bodies, connection strings, tokens and email
addresses are left out or redacted. On Vercel, find them under Logs (filter by level Error or
search `"level":"error"`).

**Alerts.** Set `ALERT_WEBHOOK_URL` (app environment, and as a repository *secret* for the
workflows) to a Slack or Discord incoming webhook, or any URL that accepts a JSON POST. The app
sends at most one alert per kind of error every 5 minutes per server instance, and the uptime and
backup workflows post when they fail.

## Backups and recovery

All user data lives in PostgreSQL, including journals and private notes, so backups are always
encrypted before they leave the runner and only you hold the key.

### 1. Turn on your provider's backups

- **Supabase**: Pro plans include daily backups; point-in-time recovery is an add-on. The free
  plan has no backups you can download, so the nightly backup below is the only copy.
- **Neon**: restore from history ("branch from a point in time") is built in; check its window
  on your plan.
- **Self-hosted**: the nightly backup below, or `pg_dump` from cron to another machine.

Provider backups restore fast but live with the same provider. The nightly backup is the copy
you own.

### 2. Nightly encrypted backup (GitHub Actions)

`.github/workflows/backup.yml` runs at 03:17 UTC: it dumps GoalFlow's schemas with `pg_dump`,
encrypts the dump with [age](https://age-encryption.org) to your public key, **restores it into a
throwaway database to prove it works**, deletes the unencrypted copy and stores the encrypted
file. CI runs the same scripts on every pull request.

One-time setup:

1. On your own computer, make a key pair and keep the private key somewhere safe and offline
   (a password manager entry plus a USB stick). Without it the backups can't be read, by anyone.

   ```bash
   brew install age            # or: sudo apt install age
   mkdir -p ~/.config/goalflow
   age-keygen -o ~/.config/goalflow/backup-key.txt   # prints "Public key: age1…"
   ```

2. Repository variables (Settings → Secrets and variables → Actions → Variables):
   - `BACKUP_AGE_RECIPIENTS`: the `age1…` public key. Several keys separated by spaces all work.
   - `BACKUP_PG_MAJOR`: your Postgres major version, if not 17 (Supabase: Settings → Infrastructure).
   - `BACKUP_ENABLED`: `true`, once the secrets below are in.

3. Repository secrets:
   - `BACKUP_DATABASE_URL`: the production connection string. On Supabase use the **Session
     pooler** string (port 5432); GitHub's runners have no IPv6, which the direct connection needs.
     A read-only role is enough.
   - Where to store the encrypted files, **recommended**: a private S3-compatible bucket.
     Cloudflare R2's free tier fits easily. Set `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`,
     `BACKUP_S3_SECRET_ACCESS_KEY` and, for R2 or Backblaze, `BACKUP_S3_ENDPOINT`
     (`https://<account>.r2.cloudflarestorage.com`). Give the key write access to that bucket
     only, and add a lifecycle rule on the bucket that deletes objects after 30 days.
   - Without a bucket, each backup is kept as a workflow artifact for 14 days
     (`BACKUP_ARTIFACT_DAYS` to change). It is encrypted, but this repository is public and
     anyone signed in to GitHub can download artifacts, so use a bucket for real data.
   - `ALERT_WEBHOOK_URL` (optional): chat alert when a backup fails.

4. Actions → Database backup → Run workflow, and check the run is green.

Run a backup by hand from your machine with the same script:

```bash
DATABASE_URL=… BACKUP_AGE_RECIPIENTS=age1… scripts/backup.sh ./backups
```

### 3. Restore

```bash
createdb goalflow_restored          # or a new Supabase/Neon database
scripts/restore.sh goalflow-20261222T031700Z.dump.age "postgres://…/goalflow_restored"
DATABASE_URL="postgres://…/goalflow_restored" npm run db:migrate   # brings an older backup up to date
```

`restore.sh` decrypts with `~/.config/goalflow/backup-key.txt` (pass another path as the third
argument), restores tables, data and row-level security policies, and refuses to run against a
database that already has GoalFlow tables, so it can't overwrite production. Then point
`DATABASE_URL` at the restored database and redeploy. Download a backup from the bucket, or from
the workflow run's Artifacts section.

Do a practice restore once now and after big schema changes; the workflow's test restore checks
the file, but only a restore by you checks that you can find the key.

**Per-user export.** Every user can download all of their data as JSON from Settings → Export
(`/api/export`) and a CSV timesheet from the Timesheet page. Deleting an account removes all of
that user's rows (cascading deletes).

**After an outage.** Reminders resume automatically: one-off reminders that came due while the
server was down fire once when it comes back, and recurring reminders skip ahead to their next
occurrence instead of replaying a backlog.
