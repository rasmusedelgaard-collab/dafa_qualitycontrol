#!/usr/bin/env bash
# Waits until a deployed DAFA Quality instance answers and runs the expected build.
#   check_deployment.sh <base url> <expected commit sha> [timeout seconds, default 300]
# Checks, in order: /healthz (the app started), /healthz/ready (the database answers) and
# /build-info.json (the commit written by CI). Exit code 0 only when all three pass.
set -uo pipefail

base="${1%/}"
expected="${2:-}"
timeout="${3:-300}"
deadline=$(( $(date +%s) + timeout ))

wait_for() {
  local path="$1" body status
  while :; do
    body="$(curl -sS --max-time 20 -w '\n%{http_code}' "$base$path" 2>/dev/null || true)"
    status="${body##*$'\n'}"
    body="${body%$'\n'*}"
    if [ "$status" = "200" ] && [ "$body" = "Healthy" ]; then
      echo "$path: Healthy"
      return 0
    fi
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "::error::$base$path did not answer Healthy within ${timeout}s (last status: ${status:-none})."
      return 1
    fi
    echo "$path: status ${status:-none}, retrying in 10s"
    sleep 10
  done
}

wait_for /healthz || exit 1
wait_for /healthz/ready || exit 1

if [ -n "$expected" ]; then
  info="$(curl -sS --max-time 20 "$base/build-info.json" || true)"
  commit="$(printf '%s' "$info" | python3 -c 'import json,sys
try:
    print(json.load(sys.stdin).get("commit",""))
except Exception:
    print("")')"
  if [ "$commit" != "$expected" ]; then
    echo "::error::$base runs commit '${commit:-unknown}', expected '$expected'."
    exit 1
  fi
  echo "build-info.json: commit $commit"
fi
