#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Nightly PostgreSQL backup for the Eneru CRM.
#
#   sudo install -m 750 -o eneru -g eneru deploy/backup.sh /usr/local/bin/eneru-backup.sh
#   sudo crontab -u eneru -e      # then add:
#   30 2 * * * /usr/local/bin/eneru-backup.sh >> /var/log/eneru-backup.log 2>&1
#
# Reads DATABASE_URL from the app's .env (URL-encode special characters in the
# password, e.g. # -> %23). Keeps 14 daily dumps. Copy them off the server too.
# ---------------------------------------------------------------------------
set -euo pipefail

APP_DIR="/var/www/eneru-crm"
BACKUP_DIR="/var/backups/eneru"
RETENTION_DAYS=14
STAMP="$(date +%Y%m%d-%H%M)"

mkdir -p "$BACKUP_DIR"

# shellcheck disable=SC1090
set -a; . "$APP_DIR/.env"; set +a

: "${DATABASE_URL:?DATABASE_URL missing from $APP_DIR/.env}"

pg_dump "$DATABASE_URL" -F c -f "$BACKUP_DIR/eneru_crm-$STAMP.dump"

# keep two weeks
find "$BACKUP_DIR" -name 'eneru_crm-*.dump' -type f -mtime +"$RETENTION_DAYS" -delete

echo "[$(date -Is)] backup written: $BACKUP_DIR/eneru_crm-$STAMP.dump"
