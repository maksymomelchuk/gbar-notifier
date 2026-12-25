#!/usr/bin/env bash
# Pulls latest code from origin and rebuilds + restarts if HEAD changed. A failed build is tried
# again after 15 minutes, or at once when something new is pushed.
# The notifier is restarted only if its own files changed, because it may log in to GBar
# when it starts. gbar-app is restarted every time, once it has been started by hand.
# Designed to be run periodically by cron — see install-deploy-cron.sh.
set -euo pipefail

cd "$(dirname "$(readlink -f "$0")")"

# Cron may start the next run while this one is still building.
if command -v flock >/dev/null; then
  exec 9>.git/deploy.lock
  flock -n 9 || exit 0
fi

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

BRANCH="${DEPLOYMENT_BRANCH:-main}"
RESTART_CMD="${DEPLOYMENT_RESTART_CMD:-pm2 restart gbar-notifier}"
RETRY_AFTER_MIN=15
ts() { date '+%Y-%m-%d %H:%M:%S'; }

git fetch --quiet origin "$BRANCH"

LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse "origin/$BRANCH")

# Which commit is running. It differs from LOCAL if an earlier run pulled the code but failed to
# build it. The script before this one left no note: then the app's build shows whether it got that far.
if [ -f .git/deployed-commit ]; then
  DEPLOYED=$(cat .git/deployed-commit)
elif [ -f dist/app/index.js ] || [ "$LOCAL" != "$REMOTE" ]; then
  DEPLOYED="$LOCAL"
  echo "$DEPLOYED" > .git/deployed-commit
else
  DEPLOYED=unknown
fi

if [ "$DEPLOYED" = "$REMOTE" ]; then
  exit 0
fi

# Cron runs this every minute, but a build that has just failed gets a pause.
FAILED=.git/deploy-failed
if [ "$(cat "$FAILED" 2>/dev/null)" = "$REMOTE" ] && [ -n "$(find "$FAILED" -mmin -"$RETRY_AFTER_MIN")" ]; then
  exit 0
fi

echo "[$(ts)] update: ${DEPLOYED:0:7} -> ${REMOTE:0:7}"

# Written first and removed at the end, so it also counts when the build is killed.
echo "$REMOTE" > "$FAILED"

git pull --ff-only origin "$BRANCH"
pnpm install --frozen-lockfile
pnpm build

if pm2 describe gbar-app >/dev/null 2>&1 9>&-; then
  echo "[$(ts)] restarting: gbar-app"
  pm2 restart gbar-app 9>&-
fi

# The notifier comes last: if anything above fails, it must not be restarted again by every retry.
# Everything in src/ except the app's folder, plus what the notifier shares with it.
if ! git cat-file -e "$DEPLOYED^{commit}" 2>/dev/null || git diff --name-only "$DEPLOYED" HEAD |
  grep -qE '^(src/[^/]+\.ts|src/app/(dates|types)\.ts|package\.json|pnpm-lock\.yaml|tsconfig\.json)$'; then
  echo "[$(ts)] restarting: $RESTART_CMD"
  # 9>&- keeps the lock out of pm2, which lives on after this script.
  eval "$RESTART_CMD" 9>&-
else
  echo "[$(ts)] notifier unchanged, not restarted"
fi

git rev-parse HEAD > .git/deployed-commit
rm -f "$FAILED"

echo "[$(ts)] deployed ${REMOTE:0:7}"
