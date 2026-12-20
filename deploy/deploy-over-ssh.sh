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
trap 'rm -rf "$ssh_dir"' EXIT
printf '%s\n' "$ROFLO_SSH_KEY" > "$ssh_dir/key"
printf '%s\n' "$ROFLO_SSH_KNOWN_HOSTS" > "$ssh_dir/known_hosts"
ssh -i "$ssh_dir/key" -o IdentitiesOnly=yes -o BatchMode=yes \
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$ssh_dir/known_hosts" \
  -o ConnectTimeout=15 "$ROFLO_SSH_USER@177.202.73.214" \
  "bash -s -- '$ROFLO_DEPLOY_SHA'" < deploy/deploy-server.sh
