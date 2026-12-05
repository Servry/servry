#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Runs the test suite against PostgreSQL.
#
# With SERVRY_TEST_POSTGRES_URL set (for example a CI service container), the tests use that server; PGPASSWORD
# and optionally SERVRY_TEST_POSTGRES_CA (file path) go with it. Without it, this script starts a throwaway
# instance with the locally installed initdb and pg_ctl: in a temporary directory, on its own port, with a
# random password, SCRAM and TLS with its own CA. Nothing is downloaded. The instance is removed afterwards.
#
# Usage: scripts/test-db/postgres.sh [command...]   (default: the whole test suite)
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)

if [ -z "${SERVRY_TEST_POSTGRES_URL:-}" ]; then
  bindir=""
  if command -v initdb >/dev/null 2>&1; then bindir=$(dirname "$(command -v initdb)")
  elif command -v pg_config >/dev/null 2>&1 && [ -x "$(pg_config --bindir)/initdb" ]; then bindir=$(pg_config --bindir)
  else bindir=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)
  fi
  if [ -z "$bindir" ] || [ ! -x "$bindir/initdb" ]; then
    echo "PostgreSQL (initdb, pg_ctl) is not installed; install it or set SERVRY_TEST_POSTGRES_URL" >&2
    exit 1
  fi
  tmp=$(mktemp -d)
  # PostgreSQL refuses to run as root; use the 'postgres' account that the packages create.
  as=()
  if [ "$(id -u)" = 0 ]; then
    id postgres >/dev/null 2>&1 || { echo "Run as a normal user (PostgreSQL refuses root)" >&2; exit 1; }
    as=(runuser -u postgres --)
  fi
  cleanup() {
    "${as[@]}" "$bindir/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
    rm -rf "$tmp"
  }
  trap cleanup EXIT
  "$root/scripts/test-db/tls.sh" "$tmp"
  password=$(openssl rand -hex 16)
  printf '%s\n' "$password" > "$tmp/pwfile"
  port=${SERVRY_TEST_POSTGRES_PORT:-$(( 20000 + RANDOM % 20000 ))}
  [ ${#as[@]} -gt 0 ] && chown -R postgres "$tmp"
  "${as[@]}" "$bindir/initdb" -D "$tmp/data" -U servry --pwfile="$tmp/pwfile" --auth=scram-sha-256 \
    --encoding=UTF8 --locale=C >/dev/null
  "${as[@]}" cp "$tmp/server.pem" "$tmp/server.key" "$tmp/data/"
  cat >> "$tmp/data/postgresql.conf" <<CONF
listen_addresses = '127.0.0.1'
port = $port
unix_socket_directories = '$tmp'
ssl = on
ssl_cert_file = 'server.pem'
ssl_key_file = 'server.key'
fsync = off
synchronous_commit = off
full_page_writes = off
max_connections = 200
CONF
  printf 'local all all scram-sha-256\nhostssl all all 127.0.0.1/32 scram-sha-256\n' > "$tmp/data/pg_hba.conf"
  "${as[@]}" "$bindir/pg_ctl" -D "$tmp/data" -l "$tmp/log" -w start >/dev/null || { cat "$tmp/log" >&2; exit 1; }
  PGPASSWORD=$password "$bindir/createdb" -h "$tmp" -p "$port" -U servry servry
  echo "PostgreSQL $("$bindir/postgres" --version | awk '{print $3}') on 127.0.0.1:$port"
  export SERVRY_TEST_POSTGRES_URL="postgres://servry@localhost:$port/servry?sslmode=verify-full"
  export SERVRY_TEST_POSTGRES_CA="$tmp/ca.pem"
  export PGPASSWORD=$password
fi

export SERVRY_TEST_DB=postgres
cd "$root"
if [ $# -gt 0 ]; then "$@"; else
  node --test "packages/*/test/*.test.ts" "apps/*/test/*.test.ts" "scripts/*.test.ts" "packages/core/src/db/postgres/*.test.ts"
fi
