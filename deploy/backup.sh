#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# eneru-backup.sh — nightly PostgreSQL backup for the Eneru CRM.
#
# Installed as: /usr/local/bin/eneru-backup.sh  (0750)
#
#   sudo install -m 750 -o <you> -g <you> deploy/backup.sh \
#        /usr/local/bin/eneru-backup.sh
#
# Cron (the editing user's own crontab, not root):
#   30 2 * * * /usr/local/bin/eneru-backup.sh >> /var/log/eneru-backup.log 2>&1
#
# IMPORTANT: /var/log is not writable by a normal user, so pre-create the log
# file or cron fails SILENTLY:
#   sudo install -m 640 -o <you> -g <you> /dev/null /var/log/eneru-backup.log
#
# pg_dump runs INSIDE the postgres container so the client version always
# matches the server. The postgres image lets its superuser connect over the
# local UNIX socket, so no password appears on the command line.
#
# Validates each dump (size AND the PGDMP magic bytes) before reporting OK.
# An unverified backup is not a backup.
# ---------------------------------------------------------------------------
set -euo pipefail

CONTAINER=${CONTAINER:-eneru-postgres}
DB_USER=${DB_USER:-crm_admin}
DB_NAME=${DB_NAME:-eneru_crm}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/eneru}
RETENTION_DAYS=${RETENTION_DAYS:-14}
STAMP="$(date +%Y%m%d-%H%M)"
OUT="$BACKUP_DIR/${DB_NAME}-$STAMP.dump"
ERR=$(mktemp)

trap 'rm -f "$ERR"' EXIT
mkdir -p "$BACKUP_DIR"

# --- dump (read-only) ------------------------------------------------------
if ! sudo -n /usr/bin/docker exec "$CONTAINER" \
      pg_dump -U "$DB_USER" -d "$DB_NAME" -F c > "$OUT" 2>"$ERR"; then
  echo "[$(date -Is)] BACKUP FAILED during pg_dump:" >&2
  cat "$ERR" >&2
  rm -f "$OUT"
  exit 1
fi

# --- verify ----------------------------------------------------------------
SIZE=$(stat -c %s "$OUT" 2>/dev/null || echo 0)
if [ "$SIZE" -lt 1000 ]; then
  echo "[$(date -Is)] BACKUP FAILED: dump is only ${SIZE} bytes" >&2
  rm -f "$OUT"
  exit 1
fi

if [ "$(head -c 5 "$OUT")" != "PGDMP" ]; then
  echo "[$(date -Is)] BACKUP FAILED: not a pg_dump custom archive" >&2
  rm -f "$OUT"
  exit 1
fi

chmod 600 "$OUT"

# --- prune -----------------------------------------------------------------
find "$BACKUP_DIR" -name "${DB_NAME}-*.dump" -type f -mtime +"$RETENTION_DAYS" -delete
COUNT=$(find "$BACKUP_DIR" -name "${DB_NAME}-*.dump" -type f | wc -l)
TOTAL=$(du -sh "$BACKUP_DIR" 2>/dev/null | cut -f1)

echo "[$(date -Is)] OK $OUT ($(numfmt --to=iec "$SIZE")) kept=$COUNT total=$TOTAL"

# ---------------------------------------------------------------------------
# LOCAL ONLY. This directory is on the same disk as the database, so a disk
# failure loses both copies. See deploy/backup-offsite.sh for the off-site leg.
# ---------------------------------------------------------------------------
