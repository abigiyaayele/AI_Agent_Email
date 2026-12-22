#!/usr/bin/env bash
# Restore a GoalFlow backup into an EMPTY database.
#
#   scripts/restore.sh goalflow-20261222T030000Z.dump.age postgres://…/goalflow_restored [identity-file]
#
# Decrypts with the age private key (default identity file: ~/.config/goalflow/backup-key.txt),
# restores, then you run `npm run db:migrate` against the new database to bring an older backup
# up to date. Also accepts an unencrypted .dump. Refuses to touch a database that already has
# GoalFlow tables, so it can't overwrite production by accident.
set -euo pipefail

file="${1:?usage: restore.sh <backup.dump.age> <target DATABASE_URL> [identity-file]}"
target="${2:?usage: restore.sh <backup.dump.age> <target DATABASE_URL> [identity-file]}"
identity="${3:-$HOME/.config/goalflow/backup-key.txt}"

existing=$(psql "$target" -XAtc "select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'users'")
if [[ "$existing" != "0" ]]; then
  echo "The target database already has GoalFlow tables. Restore into a new, empty database." >&2
  exit 1
fi

# Decrypt into a private temp dir that is removed on exit, whatever happens.
umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
dump="$file"
if [[ "$file" == *.age ]]; then
  [[ -r "$identity" ]] || { echo "Can't read the age identity file: $identity" >&2; exit 1; }
  dump="$work/backup.dump"
  age -d -i "$identity" -o "$dump" "$file"
fi

# Every database already has a "public" schema; skip the dump's CREATE SCHEMA for it.
pg_restore -l "$dump" | grep -v ' SCHEMA - public ' >"$work/toc"
pg_restore --no-owner --no-privileges --exit-on-error --use-list "$work/toc" --dbname "$target" "$dump"

tables=$(psql "$target" -XAtc "select count(*) from information_schema.tables where table_schema = 'public'")
users=$(psql "$target" -XAtc "select count(*) from users")
echo "Restored $tables tables ($users accounts). Next: DATABASE_URL=… npm run db:migrate"
