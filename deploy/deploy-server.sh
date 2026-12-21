#!/usr/bin/env bash
set -euo pipefail

sha=${1:?Missing tested commit}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid commit SHA' >&2; exit 1; }
root=${ROFLO_DEPLOY_ROOT:-/opt/roflomarket}
backup_dir=${ROFLO_BACKUP_DIR:-/var/backups/roflomarket}
lock_file=${ROFLO_DEPLOY_LOCK:-/tmp/roflomarket-deploy.lock}
cd "$root"
exec 9>"$lock_file"
flock -w 600 9 || { echo 'Another deployment did not finish in time' >&2; exit 1; }
test -f .env.production || { echo 'Missing .env.production' >&2; exit 1; }
test -z "$(git status --porcelain --untracked-files=normal)" || { echo 'Deployment checkout is not clean' >&2; exit 1; }

fetch_main() {
  local attempt
  for attempt in 1 2 3 4; do
    if GIT_TERMINAL_PROMPT=0 GIT_HTTP_LOW_SPEED_LIMIT=1 GIT_HTTP_LOW_SPEED_TIME=20 \
      timeout -k 5 45 git fetch --no-tags origin main; then
      return 0
    fi
    echo "GitHub fetch failed (attempt $attempt/4)." >&2
    if (( attempt < 4 )); then sleep $((attempt * 3)); fi
  done
  echo 'Unable to fetch current main from GitHub.' >&2
  return 1
}

fetch_main
if [[ "$(git rev-parse FETCH_HEAD)" != "$sha" ]]; then
  echo 'Skipping stale CI result: main has moved on.'
  exit 0
fi
# Checkout is run by a guard with umask 077; source files must be readable by
# the unprivileged user in the application and migration containers.
(umask 022; git checkout --detach "$sha")
compose=(docker compose --env-file .env.production -p roflomarket -f compose.prod.yml -f deploy/compose.shared.yml)
"${compose[@]}" config --quiet
"${compose[@]}" exec -T db pg_isready -U roflo -d roflo

umask 077
mkdir -p "$backup_dir"
backup_tmp=$(mktemp "$backup_dir/.backup.XXXXXXXX")
trap 'rm -f "$backup_tmp"' EXIT
"${compose[@]}" exec -T db pg_dump -U roflo -d roflo -Fc > "$backup_tmp"
test -s "$backup_tmp" || { echo 'Database backup is empty' >&2; exit 1; }
mv "$backup_tmp" "$backup_dir/$(date -u +%Y%m%dT%H%M%SZ)-${sha:0:12}.dump"

"${compose[@]}" build app migrate
"${compose[@]}" run --rm --no-deps migrate
"${compose[@]}" up -d --no-deps app
curl --fail --silent --show-error --retry 12 --retry-delay 5 --retry-all-errors \
  http://127.0.0.1:23347/health > /dev/null
curl --fail --silent --show-error --retry 3 --retry-delay 5 --retry-all-errors \
  https://semenovm.ru/roflomarket/api/events > /dev/null
echo "Deployed $sha"
