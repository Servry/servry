#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Runs the test suite against MySQL.
#
# With SERVRY_TEST_MYSQL_URL set (for example a CI service container), the tests use that server; MYSQL_PWD and
# optionally SERVRY_TEST_MYSQL_CA (file path) go with it. Without it, this script starts a throwaway instance
# with the locally installed mysqld: in a temporary directory, on its own port, with a random password,
# caching_sha2_password and TLS with its own CA. Nothing is downloaded. The instance is removed afterwards.
#
# Usage: scripts/test-db/mysql.sh [command...]   (default: the whole test suite)
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)

if [ -z "${SERVRY_TEST_MYSQL_URL:-}" ]; then
  if ! command -v mysqld >/dev/null 2>&1 && [ ! -x /usr/sbin/mysqld ]; then
    echo "MySQL (mysqld) is not installed; install it or set SERVRY_TEST_MYSQL_URL" >&2
    exit 1
  fi
  mysqld=$(command -v mysqld || echo /usr/sbin/mysqld)
  tmp=$(mktemp -d)
  pid=""
  cleanup() {
    if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
    rm -rf "$tmp"
  }
  trap cleanup EXIT
  "$root/scripts/test-db/tls.sh" "$tmp"
  password=$(openssl rand -hex 16)
  port=${SERVRY_TEST_MYSQL_PORT:-$(( 20000 + RANDOM % 20000 ))}
  user_opt=()
  [ "$(id -u)" = 0 ] && user_opt=(--user=root)
  cat > "$tmp/my.cnf" <<CONF
[mysqld]
datadir=$tmp/data
socket=$tmp/mysqld.sock
mysqlx=OFF
pid-file=$tmp/mysqld.pid
port=$port
bind-address=127.0.0.1
ssl-ca=$tmp/ca.pem
ssl-cert=$tmp/server.pem
ssl-key=$tmp/server.key
max_allowed_packet=64M
max_connections=300
innodb_flush_log_at_trx_commit=0
innodb_doublewrite=OFF
skip-log-bin
log-error=$tmp/error.log
CONF
  printf "CREATE USER 'servry'@'127.0.0.1' IDENTIFIED WITH caching_sha2_password BY '%s' REQUIRE SSL;\nGRANT ALL ON *.* TO 'servry'@'127.0.0.1';\nCREATE DATABASE servry;\n" "$password" > "$tmp/init.sql"
  "$mysqld" --defaults-file="$tmp/my.cnf" "${user_opt[@]}" --initialize-insecure --init-file="$tmp/init.sql"
  "$mysqld" --defaults-file="$tmp/my.cnf" "${user_opt[@]}" &
  pid=$!
  for _ in $(seq 1 120); do
    if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then break; fi
    if ! kill -0 "$pid" 2>/dev/null; then cat "$tmp/error.log" >&2; exit 1; fi
    sleep 0.5
  done
  echo "MySQL $("$mysqld" --version | awk '{print $3}') on 127.0.0.1:$port"
  export SERVRY_TEST_MYSQL_URL="mysql://servry@127.0.0.1:$port/servry?ssl-mode=verify-identity"
  export SERVRY_TEST_MYSQL_CA="$tmp/ca.pem"
  export MYSQL_PWD=$password
fi

export SERVRY_TEST_DB=mysql
cd "$root"
if [ $# -gt 0 ]; then "$@"; else
  node --test "packages/*/test/*.test.ts" "apps/*/test/*.test.ts" "scripts/*.test.ts" "packages/core/src/db/mysql/*.test.ts"
fi
