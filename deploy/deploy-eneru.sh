#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Eneru CRM — pull latest from GitHub, syntax-gate the front-end bundles,
# install deps, restart.
#
# Run ON eneru (the server), as user anudeep:
#   /home/anudeep/deploy-eneru.sh
#
# This is read-mostly: it never touches the database schema beyond what the
# app's own `npm run setup` does (idempotent migrations, never destructive).
# The Postgres volume `eneru-pgdata` is never modified by this script.
#
# WHY THE SYNTAX GATE EXISTS
# public/js/** is served to the browser as UNBUNDLED native ES modules with no
# build step, so a syntax error is never caught at build time — it ships
# silently. On 2026-12-03 commit 54a8327 shipped a duplicate `const button` in
# views/client-detail.js; the module failed to parse, so the app spun forever
# on "Loading your workspace…" with only a console error to show for it.
# Step 3 now parses every served .js before anything is restarted.
# ---------------------------------------------------------------------------
set -euo pipefail

APP_DIR=/opt/eneru-crm
SERVICE=eneru-crm
APP_UID=994
APP_GID=977
APP_URL="${APP_URL:-https://www.eneruopc.in}"

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

say "1/7  checking working tree"
cd "$APP_DIR"
if [ -n "$(git status --porcelain)" ]; then
  echo "ERROR: local changes present in $APP_DIR. Refusing to pull." >&2
  git status --short >&2
  exit 1
fi

BEFORE=$(git rev-parse --short HEAD)
say "2/7  git pull (currently $BEFORE)"
git pull --ff-only
AFTER=$(git rev-parse --short HEAD)
echo "HEAD: $BEFORE -> $AFTER"

if [ "$BEFORE" = "$AFTER" ]; then
  echo "Already up to date — nothing to do."
  exit 0
fi

# --- 3. syntax gate -------------------------------------------------------
# Parses every JS file the browser will actually fetch. Uses the server's own
# node (>=22) as an ESM parser; no deps, no network. Runs BEFORE npm ci and
# BEFORE the restart, so a broken bundle leaves the old process serving.
say "3/7  syntax-gate every served .js (ESM parse)"

GATE_OUT=$(mktemp /tmp/eneru-syntax-gate.XXXXXX)
GATE_COUNT=0
while IFS= read -r f; do
  GATE_COUNT=$((GATE_COUNT + 1))
  if ! node --input-type=module --check < "$f" >/dev/null 2>"$GATE_OUT"; then
    echo "" >&2
    echo "SYNTAX ERROR in $f" >&2
    cat "$GATE_OUT" >&2
    rm -f "$GATE_OUT"
    die "refusing to deploy $AFTER — a served module does not parse.
The site is untouched and still running $BEFORE. Fix it, push, re-run.
Reproduce locally:  cd $APP_DIR && node --input-type=module --check < $f"
  fi
done < <(git ls-files 'public/js/*.js' 'public/js/**/*.js')

rm -f "$GATE_OUT"
echo "gate OK: $GATE_COUNT files parse"
[ "$GATE_COUNT" -ge 12 ] || die "gate only parsed $GATE_COUNT files — glob wrong? expected ~12+.
Refusing to trust a gate that did not run."

say "4/7  npm ci --omit=dev"
sudo -n /usr/bin/docker run --rm \
  -u "$APP_UID:$APP_GID" \
  -v "$APP_DIR:/app" -w /app -e HOME=/tmp \
  node:22-alpine npm ci --omit=dev

say "5/7  claim ownership of new files"
sudo -n /usr/bin/docker run --rm -v "$APP_DIR:/w" alpine \
  chown -R "$APP_UID:$APP_GID" /w

say "6/7  apply migrations (idempotent, never deletes data)"
sudo -n /usr/bin/docker run --rm --network host \
  -u "$APP_UID:$APP_GID" \
  -v "$APP_DIR:/app" -w /app -e HOME=/tmp \
  node:22-alpine npm run setup || {
    echo "WARNING: setup returned non-zero — check migration output above." >&2
  }

say "7/7  restart + verify"
sudo -n /usr/bin/systemctl restart "$SERVICE"
sleep 4
sudo -n /usr/bin/systemctl is-active "$SERVICE"

for i in $(seq 1 20); do
  if curl -fsS --max-time 5 http://127.0.0.1:3100/api/health >/tmp/eneru-health.json 2>/dev/null; then
    echo "health: $(cat /tmp/eneru-health.json)"
    echo
    echo "Deployed $AFTER successfully (front-end gate passed)."
    if [ -n "${APP_URL:-}" ]; then
      # Confirm the public path too: DNS/tunnel can be wrong while local is fine.
      if curl -fsS --max-time 8 "$APP_URL/api/health" >/dev/null 2>&1; then
        echo "public: $APP_URL/api/health OK"
      else
        echo "WARNING: local health OK but $APP_URL/api/health failed —" >&2
        echo "         suspect DNS record type (must be a PROXIED CNAME to the tunnel), not the app." >&2
      fi
    fi
    exit 0
  fi
  sleep 1
done

die "/api/health did not come up after restart. Recent logs:
$(sudo -n /usr/bin/systemctl status "$SERVICE" --no-pager -l -n 30 2>&1 || true)"
