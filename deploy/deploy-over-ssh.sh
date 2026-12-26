#!/usr/bin/env bash
set -euo pipefail

: "${ROFLO_DEPLOY_SHA:?Missing tested commit}"
: "${ROFLO_SSH_KEY:?Missing SSH private key}"
: "${ROFLO_SSH_KNOWN_HOSTS:?Missing verified SSH host key}"
: "${ROFLO_SSH_USER:?Missing SSH user}"
[[ "$ROFLO_DEPLOY_SHA" =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid commit SHA' >&2; exit 1; }
[[ "$ROFLO_SSH_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || { echo 'Invalid SSH user' >&2; exit 1; }

umask 077
ssh_dir=$(mktemp -d)
cleanup() {
  ssh -S "$ssh_dir/control" -O exit "$ROFLO_SSH_USER@177.202.73.214" >/dev/null 2>&1 || true
  rm -rf "$ssh_dir"
}
trap cleanup EXIT
printf '%s\n' "$ROFLO_SSH_KEY" > "$ssh_dir/key"
printf '%s\n' "$ROFLO_SSH_KNOWN_HOSTS" > "$ssh_dir/known_hosts"
ssh_options=(-i "$ssh_dir/key" -o IdentitiesOnly=yes -o BatchMode=yes
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$ssh_dir/known_hosts"
  -o ConnectTimeout=15 -o ServerAliveInterval=30 -o ServerAliveCountMax=3
  -o ControlPath="$ssh_dir/control")
host="$ROFLO_SSH_USER@177.202.73.214"

# Only retry the read-only status check. Reuse its authenticated connection
# for one deployment, which must not be repeated after an uncertain failure.
ready=false
for attempt in 1 2 3 4; do
  if status=$(timeout -k 5 25 ssh "${ssh_options[@]}" -o ControlMaster=auto \
      -o ControlPersist=60 "$host" roflomarket-status </dev/null) &&
      [[ "$status" == roflomarket-deploy-key-ok ]]; then
    ready=true
    break
  fi
  ssh -S "$ssh_dir/control" -O exit "$host" >/dev/null 2>&1 || true
  rm -f "$ssh_dir/control"
  echo "SSH status check failed (attempt $attempt/4)." >&2
  if (( attempt < 4 )); then sleep 3; fi
done
if [[ "$ready" != true ]]; then
  echo 'Unable to establish deployment connection; deployment has not started.' >&2
  # Only this pre-deployment failure is safe to retry from another runner.
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then printf 'retry_safe=true\n' >> "$GITHUB_OUTPUT"; fi
  exit 1
fi
ssh "${ssh_options[@]}" -o ControlMaster=no "$host" \
  "bash -s -- '$ROFLO_DEPLOY_SHA'" < deploy/deploy-server.sh
