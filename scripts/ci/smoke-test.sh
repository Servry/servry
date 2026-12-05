#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Smoke test for a running Servry (T28), used for the container image and the Helm chart in CI and releases.
#
#   scripts/ci/smoke-test.sh <api-url> <ops-url> <command to run inside the instance...>
#
#   scripts/ci/smoke-test.sh http://127.0.0.1:4310 http://127.0.0.1:9464 docker exec servry-smoke
#   scripts/ci/smoke-test.sh http://127.0.0.1:8080 http://127.0.0.1:9464 kubectl exec deploy/servry --
#
# Waits for /healthz, /readyz and /api/health, creates a fictional administrator with the create-admin command,
# and checks the REST API with its token: no token is refused, the token reads /api/me and a table.
# The token is masked in GitHub Actions logs and never printed.
set -eu

api=$1
ops=$2
shift 2

status() { curl -s -o /dev/null -w '%{http_code}' "$@" || true; }

wait_ok() {
  i=0
  until [ "$(status "$1")" = 200 ]; do
    i=$((i + 1))
    if [ "$i" -ge 60 ]; then
      echo "::error::$1 did not return 200 within 120 seconds"
      return 1
    fi
    sleep 2
  done
  echo "ok   200 $1"
}

expect() {
  want=$1
  shift
  got=$(status "$@")
  if [ "$got" != "$want" ]; then
    echo "::error::expected $want, got $got: $*" | sed 's/Bearer [^ ]*/Bearer ***/'
    return 1
  fi
  echo "ok   $got $(echo "$*" | sed 's/Bearer [^ ]*/Bearer ***/')"
}

wait_ok "$ops/healthz"
wait_ok "$ops/readyz"
wait_ok "$api/api/health"

out=$("$@" node apps/server/src/cli.ts create-admin --name "Release Smoke Test" --email smoke-test@example.org)
token=$(printf '%s\n' "$out" | grep -o 'servry_[A-Za-z0-9_-]*' | head -n 1 || true)
if [ -z "$token" ]; then
  echo "::error::create-admin did not print an API token"
  exit 1
fi
if [ -n "${GITHUB_ACTIONS:-}" ]; then echo "::add-mask::$token"; fi
echo "ok   create-admin"

expect 401 "$api/api/me"
expect 200 -H "Authorization: Bearer $token" "$api/api/me"
expect 200 -H "Authorization: Bearer $token" "$api/api/meta"
expect 200 -H "Authorization: Bearer $token" "$api/api/t/user"
if ! curl -s -H "Authorization: Bearer $token" "$api/api/me" | grep -q 'smoke-test@example.org'; then
  echo "::error::/api/me does not return the administrator that was just created"
  exit 1
fi
echo "Smoke test passed."
