#!/usr/bin/env bash
# Stack smoke test (TASKS T-03, docs/TEST_STRATEGY.md L4). Plain bash
# (macOS bash 3.2 compatible).
#
#   scripts/test/stack-smoke.sh <category>
#
# Builds the category's backend image (or uses $SMOKE_IMAGE), starts
# <category>/docker-compose.test.yml under its own project name (Postgres in
# memory, Redis, server, worker; no host ports), seeds it, creates an admin
# user, then runs scripts/test/smoke/<category>.mjs inside the stack's
# network. Always removes the stack on exit; on failure it prints each
# service's last log lines first. Every wait has a deadline.
#
# Env: CONTAINER_CLI (default: docker on the PATH, else Kiri's), SMOKE_IMAGE
# (skip the build), SMOKE_KEEP=1 (leave the stack running to look around).
set -euo pipefail
cd "$(dirname "$0")/../.."

CAT="${1:-}"
[ -n "$CAT" ] || { echo "usage: scripts/test/stack-smoke.sh <category>"; exit 2; }
FILE="$CAT/docker-compose.test.yml"
CHECKS="scripts/test/smoke/$CAT.mjs"
[ -f "$FILE" ] && [ -f "$CHECKS" ] || { echo "no stack smoke for '$CAT' yet ($FILE, $CHECKS)"; exit 2; }

if [ -z "${CONTAINER_CLI:-}" ]; then
  if command -v docker >/dev/null 2>&1; then CONTAINER_CLI=docker
  elif [ -x "$HOME/.kiri/bin/docker" ]; then CONTAINER_CLI="$HOME/.kiri/bin/docker"
  else echo "no container engine: install Kiri (or set CONTAINER_CLI)"; exit 2; fi
fi

PROJECT="smoke-$CAT-$$"
ADMIN_EMAIL=smoke@example.com
ADMIN_PASSWORD="smoke-$$-$(date +%s)"
export SMOKE_IMAGE="${SMOKE_IMAGE:-$CAT-backend:smoke}"
compose() { $CONTAINER_CLI compose -p "$PROJECT" -f "$FILE" "$@"; }
T0=$(date +%s)
step() { echo; echo "---- [stack-smoke $CAT] $1 ($(( $(date +%s) - T0 )) s)"; }

cleanup() {
  RC=$?
  if [ "$RC" != 0 ]; then
    step "FAILED: last log lines per service"
    for S in backend worker postgres redis; do
      echo "== $S"; compose logs --no-color --tail 40 "$S" 2>&1 | cut -c1-300 || true
    done
  fi
  if [ "${SMOKE_KEEP:-0}" = 1 ]; then
    echo "stack kept: $CONTAINER_CLI compose -p $PROJECT -f $FILE down -v"
  else
    compose --profile smoke down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  exit "$RC"
}
trap cleanup EXIT INT TERM

if [ "$SMOKE_IMAGE" = "$CAT-backend:smoke" ]; then
  step "build the backend image"
  compose build backend
fi

step "start Postgres, Redis, server, worker (deadline 300 s)"
compose up -d --wait --wait-timeout 300 postgres redis backend worker

step "seed and admin user"
# Seeds and the key the shop uses, per category. Wholesale (B2B starter):
# demo catalog, then its own channel and key (seed-b2b, newest key).
case "$CAT" in
  wholesale) SEEDS="seed-initial-data seed-b2b"; KEY_ORDER=desc ;;
  *)         SEEDS="seed seed-initial-data";     KEY_ORDER=asc ;;
esac
for S in $SEEDS; do
  compose exec -T backend docker-entrypoint.sh medusa exec "./src/scripts/$S.js"
done
compose exec -T backend docker-entrypoint.sh medusa user -e "$ADMIN_EMAIL" -p "$ADMIN_PASSWORD"
PK=$(compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select token from api_key where type = '"'"'publishable'"'"' and revoked_at is null order by created_at '"$KEY_ORDER"' limit 1"' | tr -d '\r')
[ -n "$PK" ] || { echo "no publishable key after seeding"; exit 1; }

step "smoke checks ($CHECKS)"
compose --profile smoke run --rm -T \
  -e PUBLISHABLE_KEY="$PK" -e ADMIN_EMAIL="$ADMIN_EMAIL" -e ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  smoke node "$CAT.mjs"

step "done"
echo "stack-smoke: PASS ($CAT, $(( $(date +%s) - T0 )) s)"
