#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Installs Servry with PostgreSQL on one host, with Compose (docs/guide/1-install.md, way A).
#
#   curl -fsSLO https://raw.githubusercontent.com/Servry/servry/v1.0.0-alpha.8/install.sh
#   less install.sh          # read what it does
#   sh install.sh            # or: sh install.sh --dir ~/servry --email you@example.org
#
# It checks the prerequisites, downloads compose.yaml and .env.example of one Servry version into a folder,
# writes .env with a random database password, starts Servry and PostgreSQL, waits until Servry is healthy and
# creates the first administrator. Running it again is safe: it keeps an existing .env and administrator.
# Works with POSIX sh on Linux and macOS, with `docker compose`, standalone `docker-compose` (v2) or
# `podman compose`.

set -eu

VERSION=1.0.0-alpha.8
DIR=servry
EMAIL=admin@example.org
NAME=Admin
PORT=
BIND=

usage() {
  cat <<EOF
Usage: sh install.sh [options]

  --dir DIR        folder for compose.yaml and .env (default: ./servry)
  --version V      Servry version (default: $VERSION)
  --email ADDRESS  email address of the first administrator (default: admin@example.org)
  --name NAME      name of the first administrator (default: Admin)
  --port PORT      port on the host (default: 4310)
  --bind ADDRESS   address on the host (default: 127.0.0.1, only this machine)
  -h, --help       show this help
EOF
}

say() { printf '%s\n' "$*"; }
fail() { printf 'servry install: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) [ $# -ge 2 ] || fail "--dir needs a value"; DIR=$2; shift 2 ;;
    --version) [ $# -ge 2 ] || fail "--version needs a value"; VERSION=${2#v}; shift 2 ;;
    --email) [ $# -ge 2 ] || fail "--email needs a value"; EMAIL=$2; shift 2 ;;
    --name) [ $# -ge 2 ] || fail "--name needs a value"; NAME=$2; shift 2 ;;
    --port) [ $# -ge 2 ] || fail "--port needs a value"; PORT=$2; shift 2 ;;
    --bind) [ $# -ge 2 ] || fail "--bind needs a value"; BIND=$2; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; fail "unknown option: $1" ;;
  esac
done

case "$VERSION" in *[!0-9A-Za-z.-]*|'') fail "not a version: $VERSION" ;; esac
case "$EMAIL" in *@*.*) ;; *) fail "not an email address: $EMAIL" ;; esac
case "$PORT" in *[!0-9]*) fail "not a port: $PORT" ;; esac

# ---- Prerequisites ----

if command -v curl >/dev/null 2>&1; then
  fetch() { curl -fsSL -o "$2" "$1"; }
elif command -v wget >/dev/null 2>&1; then
  fetch() { wget -q -O "$2" "$1"; }
else
  fail "needs curl or wget"
fi

# The Compose command: the docker plugin, standalone docker-compose v2, or podman compose. Compose v1 cannot
# read compose.yaml (it uses the top-level 'name').
COMPOSE=
if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  COMPOSE="docker compose"; ENGINE=docker
elif command -v docker-compose >/dev/null 2>&1; then
  v=$(docker-compose version --short 2>/dev/null || true)
  case "$v" in
    1.*|v1.*|'') fail "docker-compose ${v:-(unknown version)} is not Compose v2 or later; install a current Compose (for example: brew install docker-compose)" ;;
    *) COMPOSE="docker-compose"; ENGINE=docker ;;
  esac
elif command -v podman >/dev/null 2>&1 && podman compose version >/dev/null 2>&1; then
  COMPOSE="podman compose"; ENGINE=podman
else
  fail "needs Docker with Compose v2 (docker compose or docker-compose) or Podman with podman compose"
fi
command -v "$ENGINE" >/dev/null 2>&1 || fail "found $COMPOSE but not the $ENGINE command"
$ENGINE info >/dev/null 2>&1 || fail "$ENGINE is installed but not running (start Docker Desktop, 'colima start' or 'podman machine start')"

random_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  else
    od -An -tx1 -N32 /dev/urandom | tr -d ' \n'
  fi
}

say "Servry $VERSION with $COMPOSE in $DIR"

# ---- Files ----

mkdir -p "$DIR"
cd "$DIR"
BASE="https://raw.githubusercontent.com/Servry/servry/v$VERSION"

if [ ! -f compose.yaml ]; then
  fetch "$BASE/compose.yaml" compose.yaml.tmp || { rm -f compose.yaml.tmp; fail "could not download $BASE/compose.yaml (does version $VERSION exist?)"; }
  mv compose.yaml.tmp compose.yaml
  say "Downloaded compose.yaml"
else
  say "Keeping the existing compose.yaml"
fi

if [ ! -f .env ]; then
  # The Compose project is always called 'servry', so volumes of an earlier installation on this host would be
  # reused, with a database that does not know the new password.
  if $ENGINE volume inspect servry_pgdata >/dev/null 2>&1; then
    fail "this host already has the volume servry_pgdata of an earlier Servry installation. Use that folder, or remove the old installation with '$COMPOSE down -v' in its folder (this deletes its data)."
  fi
  umask 077
  fetch "$BASE/.env.example" .env.example.tmp || { rm -f .env.example.tmp; fail "could not download $BASE/.env.example"; }
  {
    grep -v -e '^SERVRY_DB_PASSWORD=' -e '^SERVRY_VERSION=' .env.example.tmp
    echo "SERVRY_DB_PASSWORD=$(random_hex)"
    echo "SERVRY_VERSION=$VERSION"
    [ -z "$PORT" ] || echo "SERVRY_PORT=$PORT"
    [ -z "$BIND" ] || echo "SERVRY_BIND=$BIND"
  } > .env.tmp
  rm -f .env.example.tmp
  mv .env.tmp .env
  chmod 600 .env
  umask 022
  say "Wrote .env with a random database password (readable only by you)"
else
  say "Keeping the existing .env"
  grep -q '^SERVRY_DB_PASSWORD=..*' .env || fail ".env has no SERVRY_DB_PASSWORD"
fi

# ---- Start ----

$COMPOSE up -d

say "Waiting for Servry to be healthy..."
cid=
i=0
status=
while [ $i -lt 60 ]; do
  cid=$($COMPOSE ps -q servry 2>/dev/null | head -n 1)
  if [ -n "$cid" ]; then
    status=$($ENGINE inspect --format '{{.State.Health.Status}}' "$cid" 2>/dev/null || true)
    [ "$status" = healthy ] && break
  fi
  i=$((i + 1))
  sleep 3
done
if [ "$status" != healthy ]; then
  $COMPOSE logs --tail 30 servry >&2 || true
  fail "Servry did not become healthy within 3 minutes; see the log above and docs/guide/troubleshooting.md"
fi
say "Servry is healthy"

# ---- First administrator ----

out=$($COMPOSE exec -T servry node apps/server/src/cli.ts create-admin --name "$NAME" --email "$EMAIL" 2>&1) && created=1 || created=0
if [ $created = 1 ]; then
  say ""
  say "$out"
  say "Store this token now, for example in your password manager. It is not shown again."
else
  case "$out" in
    *"already exists"*) say "The administrator $EMAIL already exists; keeping it" ;;
    *) printf '%s\n' "$out" >&2; fail "could not create the administrator" ;;
  esac
fi

addr=${BIND:-127.0.0.1}
[ "$addr" = 0.0.0.0 ] && addr=127.0.0.1
say ""
say "Done. Open http://$addr:${PORT:-4310}, choose 'Sign in with token' and paste the token."
say "Next: put TLS in front and configure Servry, see docs/guide/2-configure.md."
say "Commands run in $(pwd): $COMPOSE ps | logs servry | down (keeps data) | down -v (deletes all data)"
