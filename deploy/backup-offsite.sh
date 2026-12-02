#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# eneru-crm off-site sync — push the latest backup to a remote.
#
# Designed to be ADDITIVE: if no remote is configured, it exits 0 quietly and
# the local backup remains the only copy (current state). Once you configure
# an rclone remote, this starts working with no further changes.
#
#   configure:
#     rclone config create r2 s3 provider=Cloudflare \
#       access_key_id=... secret_access_key=... endpoint=https://<acct>.r2.cloudflarestorage.com
#     # then:
#     /usr/local/bin/eneru-backup-offsite.sh r2:eneru-backups
#
#   scheduled (installed by cron alongside the local dump):
#     45 2 * * * /usr/local/bin/eneru-backup-offsite.sh r2:eneru-backups >> /var/log/eneru-backup.log 2>&1
# ---------------------------------------------------------------------------
set -uo pipefail

SRC=/var/backups/eneru
REMOTE=${1:-}
RC_CONFIG=${HOME}/.config/rclone/rclone.conf

log() { echo "[$(date -Is)] $*"; }

if [ -z "$REMOTE" ]; then
  log "OFFSITE SKIPPED: no remote argument. Backups are LOCAL-ONLY (same disk as the database)."
  log "OFFSITE HINT: configure an rclone remote, then schedule this script with that remote as \$1."
  exit 0
fi

if [ ! -f "$RC_CONFIG" ]; then
  log "OFFSITE SKIPPED: no rclone config at $RC_CONFIG — remote '$REMOTE' cannot be resolved."
  exit 0
fi

if ! command -v rclone >/dev/null 2>&1; then
  log "OFFSITE FAILED: rclone not installed."
  exit 1
fi

# newest dump only — the remote keeps history because filenames are timestamped
LATEST=$(ls -t "$SRC"/eneru_crm-*.dump 2>/dev/null | head -1)
if [ -z "$LATEST" ]; then
  log "OFFSITE FAILED: no local dump found in $SRC"
  exit 1
fi

log "OFFSITE: uploading $(basename "$LATEST") -> $REMOTE"

if ! rclone copy "$LATEST" "$REMOTE" \
      --s3-no-check-bucket \
      --retries 3 --low-level-retries 5 --timeout 60s 2>&1; then
  log "OFFSITE FAILED: rclone upload error"
  exit 1
fi

# verify it landed and the size matches
LOCAL_SIZE=$(stat -c %s "$LATEST")
REMOTE_SIZE=$(rclone size "$REMOTE/$(basename "$LATEST")" --json 2>/dev/null | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p')
if [ -n "$REMOTE_SIZE" ] && [ "$REMOTE_SIZE" = "$LOCAL_SIZE" ]; then
  log "OFFSITE OK: $(basename "$LATEST") verified remote ($REMOTE_SIZE bytes)"
else
  log "OFFSITE WARN: uploaded but size unverified (local=$LOCAL_SIZE remote=${REMOTE_SIZE:-unknown})"
fi

# prune remote copies older than 30 days (local keeps 14)
if rclone delete "$REMOTE" --min-age 30d 2>/dev/null; then
  log "OFFSITE: pruned remote copies older than 30d"
fi

exit 0
