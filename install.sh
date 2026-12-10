#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Installs Servry with PostgreSQL on one host, with Compose (docs/guide/1-install.md, way A).
#
#   mkdir servry && cd servry
#   curl -fsSLO https://raw.githubusercontent.com/Servry/servry/v1.0.0-alpha.12/install.sh
#   less install.sh          # read what it does
#   sh install.sh            # or: sh install.sh --dir ~/servry --email you@example.org
#
# It checks the prerequisites, downloads compose.yaml and .env.example of one Servry version into a folder,
# writes .env with a random database password, starts Servry and PostgreSQL, waits until Servry is healthy and
# creates the first administrator. Running it again in the same folder is safe: it keeps the existing .env, data
# and administrator. Each folder is its own Compose project; a second installation on the same host needs its own
# project name (--project) and port (--port).
# Works with POSIX sh on Linux and macOS, with `docker compose`, standalone `docker-compose` (v2) or
# `podman compose`.

set -eu

VERSION=1.0.0-alpha.12
DIR=.
EMAIL=admin@example.org
NAME=Admin
PORT=
BIND=
PROJECT=
RESET=0
DEMO=

usage() {
  cat <<EOF
Usage: sh install.sh [options]

  --dir DIR        folder for compose.yaml and .env (default: the current folder)
  --version V      Servry version (default: $VERSION)
  --email ADDRESS  email address of the first administrator (default: admin@example.org)
  --name NAME      name of the first administrator (default: Admin)
  --port PORT      port on the host (default: 4310)
  --bind ADDRESS   address on the host (default: 127.0.0.1, only this machine)
  --project NAME   Compose project name, for a second installation on this host (default: servry)
  --demo NAMES     also load fictional demo data: telecom-b2c, telecom-b2b and/or managed-it, separated
                   by commas (see docs/demo-data.md); safe to repeat
  --reset          delete the data of an earlier installation with the same project name first;
                   asks you to type the project name to confirm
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
    --project) [ $# -ge 2 ] || fail "--project needs a value"; PROJECT=$2; shift 2 ;;
    --demo) [ $# -ge 2 ] || fail "--demo needs a value"; DEMO=$2; shift 2 ;;
    --reset) RESET=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; fail "unknown option: $1" ;;
  esac
done

case "$VERSION" in *[!0-9A-Za-z.-]*|'') fail "not a version: $VERSION" ;; esac
case "$EMAIL" in *@*.*) ;; *) fail "not an email address: $EMAIL" ;; esac
case "$PORT" in *[!0-9]*) fail "not a port: $PORT" ;; esac
case "$DEMO" in *[!a-z0-9,-]*) fail "not a list of demo scenarios: $DEMO" ;; esac
case "$PROJECT" in *[!a-z0-9_-]*|[!a-z0-9]*) fail "not a project name (lower-case letters, digits, - and _): $PROJECT" ;; esac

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

# Whether something on this machine accepts connections on a TCP port of 127.0.0.1 (any program, not only
# containers: with Colima or Podman machine a busy host port does not stop the container from starting).
port_in_use() {
  if command -v nc >/dev/null 2>&1; then
    nc -z 127.0.0.1 "$1" >/dev/null 2>&1
  elif command -v curl >/dev/null 2>&1; then
    rc=0; curl -s -o /dev/null --max-time 3 "http://127.0.0.1:$1/" || rc=$?
    [ "$rc" != 7 ] && [ "$rc" != 28 ]
  else
    rc=0; wget -q -T 3 -t 1 -O /dev/null "http://127.0.0.1:$1/" >/dev/null 2>&1 || rc=$?
    [ "$rc" != 4 ]
  fi
}

# Whether Servry itself answers on a port: its unauthenticated sign-in configuration is JSON with "oidc".
servry_answers() {
  if command -v curl >/dev/null 2>&1; then
    body=$(curl -fsS --max-time 5 "http://$1:$2/api/auth/config" 2>/dev/null || true)
  else
    body=$(wget -q -T 5 -t 1 -O - "http://$1:$2/api/auth/config" 2>/dev/null || true)
  fi
  case "$body" in *'"oidc"'*) return 0 ;; *) return 1 ;; esac
}

set_env() { # set_env KEY VALUE: replace the line in .env, keeping it readable only by you
  (
    umask 077
    grep -v "^$1=" .env > .env.tmp || true
    echo "$1=$2" >> .env.tmp
    mv .env.tmp .env
    chmod 600 .env
  )
}

say "Servry $VERSION with $COMPOSE"

# ---- Files ----

mkdir -p "$DIR"
cd "$DIR"
say "Installing in $(pwd)"
BASE="https://raw.githubusercontent.com/Servry/servry/v$VERSION"

if [ ! -f compose.yaml ]; then
  fetch "$BASE/compose.yaml" compose.yaml.tmp || { rm -f compose.yaml.tmp; fail "could not download $BASE/compose.yaml (does version $VERSION exist?)"; }
  mv compose.yaml.tmp compose.yaml
  say "Downloaded compose.yaml"
else
  say "Keeping the existing compose.yaml"
fi

# Volumes, containers and networks of a Compose project carry the project name as a label.
project_volumes() { $ENGINE volume ls -q --filter "label=com.docker.compose.project=$1" 2>/dev/null; }

delete_project() {
  if ! (exec </dev/tty) 2>/dev/null; then
    fail "--reset needs a terminal to confirm; nothing was deleted"
  fi
  printf 'This deletes all data of the Servry installation "%s" on this host (database and attachments).\n' "$1" >/dev/tty
  printf 'Type the project name to confirm: ' >/dev/tty
  read -r answer </dev/tty || answer=
  [ "$answer" = "$1" ] || fail "not confirmed; nothing was deleted"
  ids=$($ENGINE ps -aq --filter "label=com.docker.compose.project=$1")
  [ -z "$ids" ] || $ENGINE rm -f $ids >/dev/null
  ids=$($ENGINE network ls -q --filter "label=com.docker.compose.project=$1")
  [ -z "$ids" ] || $ENGINE network rm $ids >/dev/null
  ids=$(project_volumes "$1")
  [ -z "$ids" ] || $ENGINE volume rm $ids >/dev/null
  say "Deleted the earlier installation \"$1\""
}

if [ -f .env ]; then
  # An installation in this folder: keep it, under the project name it was installed with.
  existing=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' .env | tail -n 1)
  existing=${existing:-servry}
  if [ -n "$PROJECT" ] && [ "$PROJECT" != "$existing" ]; then
    fail "this folder is already installed as project \"$existing\"; leave out --project, or use another --dir"
  fi
  [ "$RESET" = 0 ] || fail "--reset only works for a new installation; this folder already has one (to start over: $COMPOSE down -v here, which deletes its data, and remove .env)"
  PROJECT=$existing
  say "Keeping the existing .env (project $PROJECT)"
  grep -q '^SERVRY_DB_PASSWORD=..*' .env || fail ".env has no SERVRY_DB_PASSWORD"
  # --port and --bind on a rerun change where this installation listens.
  current=$(sed -n 's/^SERVRY_PORT=//p' .env | tail -n 1)
  if [ -n "$PORT" ] && [ "$PORT" != "${current:-4310}" ]; then
    port_in_use "$PORT" && fail "port $PORT is already in use on this machine; choose another with --port"
    set_env SERVRY_PORT "$PORT"; say "Servry will listen on port $PORT"
  fi
  [ -z "$BIND" ] || set_env SERVRY_BIND "$BIND"
else
  PROJECT=${PROJECT:-servry}
  # Volumes with this project name belong to another folder: their database has a password this new .env does
  # not know. Never reuse or delete them silently.
  if [ -n "$(project_volumes "$PROJECT")" ] || $ENGINE volume inspect "${PROJECT}_pgdata" >/dev/null 2>&1; then
    if [ "$RESET" = 1 ]; then
      delete_project "$PROJECT"
    else
      n=2
      while [ -n "$(project_volumes "servry$n")" ]; do n=$((n + 1)); done
      fail "this host already has a Servry installation named \"$PROJECT\" (from another folder). Choose one:
  - keep using it: run the installer in that folder with --dir <that folder>;
  - install a second one next to it: add --project servry$n --port $((4309 + n));
  - delete it and start over: add --reset (asks to confirm; deletes its data)."
    fi
  fi
  p=${PORT:-4310}
  if port_in_use "$p" || $ENGINE ps --format '{{.Ports}}' 2>/dev/null | grep -q ":$p->"; then
    fail "port $p is already in use on this machine (by another program or container); choose a free one with --port, for example --port $((p + 1))"
  fi
  umask 077
  fetch "$BASE/.env.example" .env.example.tmp || { rm -f .env.example.tmp; fail "could not download $BASE/.env.example"; }
  {
    grep -v -e '^SERVRY_DB_PASSWORD=' -e '^SERVRY_VERSION=' -e '^COMPOSE_PROJECT_NAME=' .env.example.tmp
    echo "COMPOSE_PROJECT_NAME=$PROJECT"
    echo "SERVRY_DB_PASSWORD=$(random_hex)"
    echo "SERVRY_VERSION=$VERSION"
    [ -z "$PORT" ] || echo "SERVRY_PORT=$PORT"
    [ -z "$BIND" ] || echo "SERVRY_BIND=$BIND"
  } > .env.tmp
  rm -f .env.example.tmp
  mv .env.tmp .env
  chmod 600 .env
  umask 022
  say "Wrote .env for project $PROJECT with a random database password (readable only by you)"
fi
export COMPOSE_PROJECT_NAME="$PROJECT"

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

# The container is healthy, but the address people open must reach this Servry and not another program.
PORT=$(sed -n 's/^SERVRY_PORT=//p' .env | tail -n 1)
BIND=$(sed -n 's/^SERVRY_BIND=//p' .env | tail -n 1)
addr=${BIND:-127.0.0.1}
[ "$addr" = 0.0.0.0 ] && addr=127.0.0.1
i=0
until servry_answers "$addr" "${PORT:-4310}"; do
  i=$((i + 1))
  if [ $i -ge 10 ]; then
    fail "Servry runs, but http://$addr:${PORT:-4310} does not reach it: another program probably uses port ${PORT:-4310}. Run the installer again in this folder with a free port, for example: sh install.sh --dir $DIR --port $(( ${PORT:-4310} + 1 ))"
  fi
  sleep 2
done

# ---- First administrator ----

out=$($COMPOSE exec -T servry node apps/server/src/cli.ts create-admin --name "$NAME" --email "$EMAIL" 2>&1) && created=1 || created=0
if [ $created = 1 ]; then
  say ""
  say "$out"
  say "Store this token now, for example in your password manager. It is not shown again."
else
  case "$out" in
    *"already exists"*)
      say "The administrator $EMAIL already exists; keeping it and its token."
      say "Lost the token? A new one (the old one then stops working): $COMPOSE exec servry node apps/server/src/cli.ts create-token --email $EMAIL" ;;
    *) printf '%s\n' "$out" >&2; fail "could not create the administrator" ;;
  esac
fi

if [ -n "$DEMO" ]; then
  # shellcheck disable=SC2046 # one argument per scenario
  $COMPOSE exec -T servry node apps/server/src/cli.ts seed $(printf '%s' "$DEMO" | tr ',' ' ') || fail "could not load the demo data"
fi

say ""
say "Done. Open http://$addr:${PORT:-4310}, choose 'Sign in with token' and paste the token."
say "Next: put TLS in front and configure Servry, see docs/guide/2-configure.md."
say "Commands run in $(pwd): $COMPOSE ps | logs servry | down (keeps data) | down -v (deletes all data)"
