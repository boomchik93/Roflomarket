#!/usr/bin/env bash
set -euo pipefail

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

run_deploy_script() (
  local sha=$1 script_file
  umask 077
  script_file=$(mktemp)
  trap 'rm -f "$script_file"' EXIT
  git show "$sha:deploy/deploy-server.sh" > "$script_file"
  bash "$script_file" "$sha" </dev/null
)

main() {
  export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
  local command=${SSH_ORIGINAL_COMMAND:-} prefix="bash -s -- '" sha
  if [[ "$command" == 'roflomarket-status' ]]; then
    echo 'roflomarket-deploy-key-ok'
    return 0
  fi
  [[ "$command" == "$prefix"*\' ]] || { echo 'Command not allowed' >&2; return 1; }
  sha=${command#"$prefix"}
  sha=${sha%\'}
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid commit SHA' >&2; return 1; }
  cd /opt/roflomarket
  fetch_main
  [[ "$(git rev-parse FETCH_HEAD)" == "$sha" ]] || { echo 'Commit is not current main' >&2; return 1; }
  # Never execute data sent by the SSH client or feed a shell script through stdin.
  run_deploy_script "$sha"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
