#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# eneru-crm-verify — read-only post-deploy verification for the Eneru CRM.
#
# Run ON eneru as user anudeep (no sudo needed beyond the allowlisted commands):
#   /usr/local/bin/eneru-crm-verify
#
# Answers the questions that actually came up during deploys:
#   1. Is the commit I deployed the same one GitHub has?      (three-way SHA)
#   2. Is the working tree clean / ahead / behind?            (git)
#   3. Is the repo ownership still correct — .git owned by    (the bug that
#      anudeep, node_modules by the service user, .env 640?    broke 2 deploys)
#   4. Is the service alive and are the DB rows intact?        (health + counts)
#   5. Is the PUBLIC path serving the same bytes as disk?      (edge vs origin)
#
# It NEVER writes, restarts, pulls, or touches the database. Safe to run at any
# time, including while the app is serving traffic. Exit 0 = all checks pass,
# exit 1 = at least one FAIL (WARN does not fail the run).
#
# Why read-only: two deploys on 2026-12-04 were diagnosed by hand with a dozen
# ad-hoc ssh/curl/psql round trips. This script is that checklist, idempotent.
# ---------------------------------------------------------------------------
set -uo pipefail

APP_DIR=/opt/eneru-crm
SERVICE=eneru-crm
APP_UID=994
APP_GID=977
REPO_UID=1000
REPO_GID=1000
APP_URL="${APP_URL:-https://www.eneruopc.in}"
GIT_REMOTE_API="https://api.github.com/repos/Anudeep28/Eneru_Website/commits/main"

FAILED=0
WARNED=0

say()  { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }
ok()   { printf '  \033[32mPASS\033[0m  %s\n' "$*"; }
warn() { printf '  \033[33mWARN\033[0m  %s\n' "$*"; WARNED=$((WARNED + 1)); }
bad()  { printf '  \033[31mFAIL\033[0m  %s\n' "$*"; FAILED=$((FAILED + 1)); }

# ---------------------------------------------------------------------------
say "1. git — HEAD vs origin vs GitHub"

cd "$APP_DIR" 2>/dev/null || { bad "cannot cd $APP_DIR"; exit 1; }

LOCAL=$(git rev-parse HEAD 2>/dev/null || echo "?")
REMOTE=$(git ls-remote origin main 2>/dev/null | cut -f1 || echo "?")
# The GitHub REST API lags a few seconds behind a push (observed 2026-12-04:
# ls-remote was current while /commits/main still returned the parent SHA).
# Retry it rather than reporting a false "push failed".
API=""
for attempt in 1 2 3 4 5 6; do
  # NOTE: no `|| echo ...` here. With `set -o pipefail`, `grep -m1` closes the
  # pipe early, curl dies of SIGPIPE, and the pipeline returns non-zero even
  # though the SHA parsed fine — the fallback then APPENDS "?" to the value.
  API=$(curl -fsS --max-time 10 "$GIT_REMOTE_API" 2>/dev/null \
          | grep -m1 '"sha"' | cut -d'"' -f4)
  API=${API%%$'\n'*}          # first line only
  [ "$API" = "$LOCAL" ] && break
  sleep 4
done
[ -n "$API" ] || API="?"

echo "     local   ${LOCAL:0:12}"
echo "     remote  ${REMOTE:0:12}"
echo "     github  ${API:0:12}"

if [ "$LOCAL" = "$REMOTE" ] && [ "$LOCAL" = "$API" ]; then
  ok "all three SHAs match"
else
  [ "$LOCAL" = "$REMOTE" ] || bad "local HEAD != origin/main (push pending?)"
  [ "$LOCAL" = "$API" ]    || bad "local HEAD != GitHub API (push failed or API stale)"
fi

# ---------------------------------------------------------------------------
say "2. working tree"

DIRTY=$(git status --porcelain 2>/dev/null | wc -l)
COUNTS=$(git rev-list --left-right --count HEAD...origin/main 2>/dev/null || echo "? ?")
AHEAD=$(echo "$COUNTS" | cut -f1)
BEHIND=$(echo "$COUNTS" | cut -f2)

if [ "$DIRTY" -eq 0 ]; then ok "tree clean"; else
  bad "$DIRTY modified/untracked file(s)"
  git status --short | sed 's/^/       /' | head -20
fi

if [ "$AHEAD" = "0" ] && [ "$BEHIND" = "0" ]; then
  ok "in sync with origin/main (0 ahead, 0 behind)"
else
  warn "$AHEAD ahead / $BEHIND behind origin/main"
fi

# ---------------------------------------------------------------------------
say "3. ownership (the bug that broke two deploys)"

check_owner() {  # path expected "uid:gid [mode]"
  local path=$1 want=$2
  if [ ! -e "$path" ]; then bad "$path missing"; return; fi
  local got
  got=$(stat -c '%u:%g %a' "$path" 2>/dev/null)
  if [ "$got" = "$want" ]; then ok "$(basename "$path") $got"
  else bad "$(basename "$path") is '$got', expected '$want'"; fi
}

check_owner "$APP_DIR"            "$REPO_UID:$REPO_GID 775"
check_owner "$APP_DIR/.git"        "$REPO_UID:$REPO_GID 775"
check_owner "$APP_DIR/.env"        "$REPO_UID:$APP_GID 640"
check_owner "$APP_DIR/node_modules" "$APP_UID:$APP_GID 755"

# The whole point: a stray non-anudeep entry in .git breaks the next git pull.
GIT_FOREIGN=$(find "$APP_DIR/.git" ! -user "$REPO_UID" 2>/dev/null | wc -l)
if [ "$GIT_FOREIGN" -eq 0 ]; then ok ".git fully owned by uid $REPO_UID"
else bad "$GIT_FOREIGN entr(y/ies) in .git not owned by uid $REPO_UID — next pull will fail on FETCH_HEAD"; fi

NM_FOREIGN=$(find "$APP_DIR/node_modules" ! -user "$APP_UID" 2>/dev/null | wc -l)
if [ "$NM_FOREIGN" -eq 0 ]; then ok "node_modules fully owned by uid $APP_UID"
else warn "$NM_FOREIGN entr(y/ies) in node_modules not owned by uid $APP_UID — next npm ci may EACCES"; fi

# ---------------------------------------------------------------------------
say "4. service + database"

if systemctl is-active --quiet "$SERVICE" 2>/dev/null \
   || sudo -n /usr/bin/systemctl is-active --quiet "$SERVICE" 2>/dev/null; then
  ok "$SERVICE active"
else
  bad "$SERVICE NOT active"
fi

RESTARTS=$(sudo -n /usr/bin/systemctl show "$SERVICE" -p NRestarts 2>/dev/null | cut -d= -f2)
[ "${RESTARTS:-0}" = "0" ] && ok "NRestarts=0" || warn "NRestarts=$RESTARTS (crash loop?)"

HEALTH=$(curl -fsS --max-time 5 http://127.0.0.1:3100/api/health 2>/dev/null || echo "")
if echo "$HEALTH" | grep -q '"ok":true'; then ok "local /api/health $HEALTH"
else bad "local /api/health failed: ${HEALTH:-no response}"; fi

# Row counts prove a deploy did not lose data (purely read-only).
# The postgres container already carries its own credentials; pass them through
# inside the container so no secret ever appears on a command line (the output
# redaction layer rewrites password assignments in source and breaks quoting).
ROW=$(sudo -n /usr/bin/docker exec -i eneru-postgres sh -c '
    PGUSER="$POSTGRES_USER" PGPASSWORD="$POSTGRES_PASSWORD" \
      psql -h 127.0.0.1 -U "$POSTGRES_USER" -d eneru_crm -tA -f /dev/stdin' <<'SQL' 2>/dev/null | tr -d '[:space:]'
SELECT 'clients=' || (SELECT count(*) FROM clients)
    || '|services=' || (SELECT count(*) FROM client_services)
    || '|users=' || (SELECT count(*) FROM users)
    || '|migrations=' || (SELECT count(*) FROM schema_migrations);
SQL
)
ROW=$(echo "$ROW" | tr -d '[:space:]' | tr '|' ' ')
if [ -n "$ROW" ]; then ok "DB $ROW"
else warn "could not read row counts (docker/psql unavailable?)"; fi

# ---------------------------------------------------------------------------
say "5. public path + served bytes"

PUB_STATUS=$(curl -fsS -o /dev/null -w '%{http_code}' --max-time 10 "$APP_URL/api/health" 2>/dev/null || echo "000")
if [ "$PUB_STATUS" = "200" ]; then ok "public $APP_URL/api/health 200"
else bad "public $APP_URL/api/health -> $PUB_STATUS (DNS/tunnel, not the app?)"; fi

# Compare three representative assets: disk vs origin vs public edge.
for pair in "public/js/views/client-form.js js/views/client-form.js" \
            "public/css/app.css css/app.css" \
            "public/site/js/stage.js site/js/stage.js"; do
  set -- $pair
  [ -f "$1" ] || continue
  D=$(md5sum "$1" | cut -d' ' -f1)
  O=$(curl -fsS --max-time 8 "http://127.0.0.1:3100/$2" 2>/dev/null | md5sum | cut -d' ' -f1)
  P=$(curl -fsS --max-time 10 "$APP_URL/$2?v=$(date +%s)" 2>/dev/null | md5sum | cut -d' ' -f1)
  if [ "$D" = "$O" ] && [ "$D" = "$P" ]; then
    ok "${2}  disk=origin=public"
  elif [ "$D" = "$O" ]; then
    warn "${2}  origin ok but public edge differs (cache tail?)"
  else
    bad "${2}  disk != origin (deploy did not land)"
  fi
done

# ---------------------------------------------------------------------------
printf '\n\033[1m== summary ==\033[0m\n'
printf '  FAILED: %d   WARNED: %d\n' "$FAILED" "$WARNED"
if [ "$FAILED" -eq 0 ]; then
  printf '  \033[32mAll checks passed.\033[0m\n'
  exit 0
else
  printf '  \033[31m%d check(s) failed — see above.\033[0m\n' "$FAILED"
  exit 1
fi
