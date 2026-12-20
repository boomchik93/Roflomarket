#!/usr/bin/env bash
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

command=${SSH_ORIGINAL_COMMAND:-}
if [[ "$command" == 'roflomarket-status' ]]; then
  echo 'roflomarket-deploy-key-ok'
  exit 0
fi
prefix="bash -s -- '"
[[ "$command" == "$prefix"*\' ]] || { echo 'Command not allowed' >&2; exit 1; }
sha=${command#"$prefix"}
sha=${sha%\'}
[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid commit SHA' >&2; exit 1; }

cd /opt/roflomarket
git fetch --no-tags origin main
[[ "$(git rev-parse FETCH_HEAD)" == "$sha" ]] || { echo 'Commit is not current main' >&2; exit 1; }
# Ignore the SSH client's stdin: execute only the script committed to current main.
git show "$sha:deploy/deploy-server.sh" | bash -s -- "$sha"
