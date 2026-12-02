#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# eneru-crm preflight — systemd ExecStartPre guard.
#
# Installed as: /usr/local/bin/eneru-crm-preflight.sh  (root:root 0755)
#
#   sudo install -m 755 -o root -g root deploy/eneru-crm-preflight.sh \
#        /usr/local/bin/eneru-crm-preflight.sh
#
# WHY THIS EXISTS
#   The app reads its settings from .env. The service runs as `eneru`, but .env
#   is edited by a different user. Editing rewrites the file and can reset its
#   group, after which the service cannot read it — DATABASE_URL reads empty and
#   the app dies with "Cannot reach PostgreSQL". That message points at the
#   database, which is the wrong place to look, and the service crash-loops.
#
#   This guard checks readability BEFORE the app starts and fails with one
#   specific, actionable message instead.
#
# NOTE: deliberately does NOT use runuser/su for the permission test — runuser
# requires root and adds failure modes. The mode/owner arithmetic below answers
# "can this uid read this file?" exactly.
# ---------------------------------------------------------------------------
set -uo pipefail

ENV_FILE=${ENV_FILE:-/opt/eneru-crm/.env}
SVC_USER=${SVC_USER:-eneru}
SVC_UID=${SVC_UID:-994}
SVC_GID=${SVC_GID:-977}

fail() {
  echo "PREFLIGHT FAILED: $*" >&2
  echo "" >&2
  echo "The service ($SVC_USER, uid $SVC_UID) cannot read $ENV_FILE." >&2
  echo "This usually means the file's group was reset when it was edited." >&2
  echo "" >&2
  echo "  current:   $(stat -c '%U:%G %a  (uid %u, gid %g)' "$ENV_FILE" 2>/dev/null || echo MISSING)" >&2
  echo "  required:  640, with group matching gid $SVC_GID" >&2
  echo "" >&2
  echo "Fix with either:" >&2
  echo "  sudo eneru-env-set KEY               # repairs perms + restarts" >&2
  echo "  sudo chown anudeep:$SVC_USER $ENV_FILE && sudo chmod 640 $ENV_FILE" >&2
  exit 1
}

[ -f "$ENV_FILE" ] || fail "file does not exist"

read -r FUID FGID FMODE < <(stat -c '%u %g %a' "$ENV_FILE")
MODE_NUM=$((8#$FMODE))

can_read=0
if [ "$FUID" -eq "$SVC_UID" ]; then
  (( (MODE_NUM & 0400) != 0 )) && can_read=1
elif [ "$FGID" -eq "$SVC_GID" ] || id -G "$SVC_USER" 2>/dev/null | tr ' ' '\n' | grep -qx "$FGID"; then
  (( (MODE_NUM & 0040) != 0 )) && can_read=1
else
  (( (MODE_NUM & 0004) != 0 )) && can_read=1
fi

[ "$can_read" -eq 1 ] || fail "no read permission for uid $SVC_UID (file is $FUID:$FGID $FMODE)"

# A readable-but-empty file is equally fatal; catch it before the app does.
grep -q '^DATABASE_URL=' "$ENV_FILE" 2>/dev/null || fail "file is readable but DATABASE_URL is missing"

# Non-fatal nudges for settings that only fail later, at send time.
grep -qE '^SMTP_PASS=.+' "$ENV_FILE" 2>/dev/null \
  || echo "preflight note: SMTP_PASS is empty — email delivery will fail (not fatal)" >&2

echo "preflight OK: uid $SVC_UID can read $ENV_FILE ($FMODE, DATABASE_URL present)"
exit 0
