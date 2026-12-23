#!/usr/bin/env bash
# Encrypted GoalFlow database backup.
#
#   DATABASE_URL=postgres://… BACKUP_AGE_RECIPIENTS="age1… age1…" scripts/backup.sh [out-dir]
#
# Writes <out-dir>/goalflow-<UTC timestamp>.dump.age (default out-dir: ./backups) and prints its
# path. The dump is piped straight into `age`, so an unencrypted copy never touches the disk.
# Only the age *public* key(s) are needed here; keep the private key offline (see DEPLOYMENT.md).
#
# Set BACKUP_PLAINTEXT_COPY=<path> to also keep an unencrypted copy (used by CI to test the
# restore on a throwaway database, then deleted).
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_AGE_RECIPIENTS:?BACKUP_AGE_RECIPIENTS is required (one or more age public keys, space separated)}"
command -v pg_dump >/dev/null || { echo "pg_dump is not installed" >&2; exit 1; }
command -v age >/dev/null || { echo "age is not installed (https://age-encryption.org)" >&2; exit 1; }

out_dir="${1:-backups}"
mkdir -p "$out_dir"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$out_dir/goalflow-$stamp.dump.age"

recipients=()
for r in $BACKUP_AGE_RECIPIENTS; do
  [[ "$r" == age1* ]] || { echo "Not an age public key: ${r:0:8}…" >&2; exit 1; }
  recipients+=(-r "$r")
done

# Only GoalFlow's own schemas: on Supabase this skips auth, storage and other platform schemas
# that a plain Postgres can't restore. `drizzle` holds the migration history.
dump=(pg_dump --format=custom --compress=6 --no-owner --no-privileges --schema=public --schema=drizzle "$DATABASE_URL")

umask 077
if [[ -n "${BACKUP_PLAINTEXT_COPY:-}" ]]; then
  "${dump[@]}" | tee "$BACKUP_PLAINTEXT_COPY" | age "${recipients[@]}" -o "$file"
else
  "${dump[@]}" | age "${recipients[@]}" -o "$file"
fi

# A custom-format dump is never this small; catch an empty pipe early.
size=$(wc -c <"$file")
if (( size < 1024 )); then
  echo "Backup looks empty ($size bytes); refusing to keep it." >&2
  rm -f "$file"
  exit 1
fi
echo "$file"
