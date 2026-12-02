#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Eneru CRM — pull latest from GitHub, install deps, restart.
#
# Run ON eneru (the server), as user anudeep:
#   /opt/eneru-crm/scripts/deploy-eneru.sh
#
# This is read-mostly: it never touches the database schema beyond what the
# app's own `npm run setup` does (idempotent migrations, never destructive).
# The Postgres volume `eneru-pgdata` is never modified by this script.
# ---------------------------------------------------------------------------
set -euo pipefail

APP_DIR=/opt/eneru-crm
SERVICE=eneru-crm
APP_UID=994
APP_GID=977

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

say "1/6  checking working tree"
cd "$APP_DIR"
if [ -n "$(git status --porcelain)" ]; then
  echo "ERROR: local changes present in $APP_DIR. Refusing to pull." >&2
  git status --short >&2
  exit 1
fi

BEFORE=$(git rev-parse --short HEAD)
say "2/6  git pull (currently $BEFORE)"
git pull --ff-only
AFTER=$(git rev-parse --short HEAD)
echo "HEAD: $BEFORE -> $AFTER"

if [ "$BEFORE" = "$AFTER" ]; then
  echo "Already up to date — nothing to do."
  exit 0
fi

say "3/6  npm ci --omit=dev"
sudo -n /usr/bin/docker run --rm \
  -u "$APP_UID:$APP_GID" \
  -v "$APP_DIR:/app" -w /app -e HOME=/tmp \
  node:22-alpine npm ci --omit=dev

say "4/6  claim ownership of new files"
sudo -n /usr/bin/docker run --rm -v "$APP_DIR:/w" alpine \
  chown -R "$APP_UID:$APP_GID" /w

say "5/6  apply migrations (idempotent, never deletes data)"
sudo -n /usr/bin/docker run --rm --network host \
  -u "$APP_UID:$APP_GID" \
  -v "$APP_DIR:/app" -w /app -e HOME=/tmp \
  node:22-alpine npm run setup || {
    echo "WARNING: setup returned non-zero — check migration output above." >&2
  }

say "6/6  restart + verify"
sudo -n /usr/bin/systemctl restart "$SERVICE"
sleep 4
sudo -n /usr/bin/systemctl is-active "$SERVICE"

for i in $(seq 1 20); do
  if curl -fsS --max-time 5 http://127.0.0.1:3100/api/health >/tmp/eneru-health.json 2>/dev/null; then
    echo "health: $(cat /tmp/eneru-health.json)"
    echo
    echo "Deployed $AFTER successfully."
    exit 0
  fi
  sleep 1
done

echo "ERROR: /api/health did not come up. Recent logs:" >&2
sudo -n /usr/bin/systemctl status "$SERVICE" --no-pager -l -n 30 >&2 || true
exit 1
