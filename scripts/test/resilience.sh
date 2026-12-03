#!/usr/bin/env bash
# Resilience test (TASKS T-09, docs/TEST_STRATEGY.md L7). Plain bash
# (macOS bash 3.2 compatible).
#
#   scripts/test/resilience.sh <category>
#
# Starts and seeds the category's test stack (as stack-smoke.sh), then
# breaks one part at a time and runs the stack smoke checks (which place an
# order) after each:
#   1. Redis restart (event bus, cache, locks).
#   2. Worker killed, an order placed, the worker started 5 s later: it must
#      still handle the queued order.placed event.
#   3. Every database connection of the server and worker dropped
#      (pg_terminate_backend): the pools must reconnect.
# Postgres itself is not restarted: the test stack keeps it in memory.
#
# Env: as stack-smoke.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."

CAT="${1:-}"
[ -n "$CAT" ] || { echo "usage: scripts/test/resilience.sh <category>"; exit 2; }
FILE="$CAT/docker-compose.test.yml"
[ -f "$FILE" ] && [ -f "scripts/test/smoke/$CAT.mjs" ] || { echo "no test stack for '$CAT' ($FILE)"; exit 2; }

TAG=resilience
. scripts/test/lib/stack.sh

smoke() {
  compose --profile smoke run --rm -T \
    -e PUBLISHABLE_KEY="$PK" -e ADMIN_EMAIL="$ADMIN_EMAIL" -e ADMIN_PASSWORD="$ADMIN_PASSWORD" \
    smoke node "$CAT.mjs"
}
healthy() { compose up -d --wait --wait-timeout 120 --no-deps backend worker; }

stack_start
stack_seed

step "1. Redis restart"
compose restart redis
compose up -d --wait --wait-timeout 60 --no-deps redis
healthy
smoke

step "2. worker down while an order is placed, started again 5 s later"
compose kill worker
( sleep 5; compose up -d --no-deps worker >/dev/null 2>&1 ) &
STARTER=$!
smoke # check 11 waits (up to 60 s) for the restarted worker to handle the queued order.placed
wait "$STARTER"
compose up -d --wait --wait-timeout 120 --no-deps worker

step "3. database connections dropped"
DROPPED=$(stack_sql "select count(pg_terminate_backend(pid)) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()")
echo "connections dropped: $DROPPED"
[ "$DROPPED" -gt 0 ] || { echo "no connections to drop"; exit 1; }
smoke
healthy

step "done"
echo "resilience: PASS ($CAT, $(( $(date +%s) - T0 )) s)"
