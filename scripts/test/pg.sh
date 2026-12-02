#!/usr/bin/env bash
# Throwaway Postgres for tests only (TASKS T-01, docs/TEST_STRATEGY_DRAFT.md §4.3).
# Data lives in memory (tmpfs) and crash safety is off (fsync,
# synchronous_commit, full_page_writes), so the Medusa test runner's
# create-and-migrate per spec file is faster. Never use it for real data.
#
#   scripts/test/pg.sh up      start it (port $TEST_PG_PORT, default 55439)
#   scripts/test/pg.sh down    remove it (data is gone)
#   scripts/test/pg.sh env     print the DB_* settings for verify.sh
#
# Example:
#   scripts/test/pg.sh up
#   eval "$(scripts/test/pg.sh env)"
#   VERIFY_HTTP_PARALLEL=1 VERIFY_HTTP_SHARDS=4 scripts/verify.sh booking-services/backend
set -euo pipefail

NAME=medusa-test-pg
PORT="${TEST_PG_PORT:-55439}"
if [ -z "${CONTAINER_CLI:-}" ]; then
  if [ -x "$HOME/.kiri/bin/docker" ]; then CONTAINER_CLI="$HOME/.kiri/bin/docker"
  elif command -v docker >/dev/null 2>&1; then CONTAINER_CLI=docker
  else echo "no container engine: install Kiri (or set CONTAINER_CLI)"; exit 2; fi
fi

case "${1:-}" in
  up)
    if [ "$($CONTAINER_CLI inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null || true)" = true ]; then
      echo "$NAME already running on port $PORT"; exit 0
    fi
    $CONTAINER_CLI rm -f "$NAME" >/dev/null 2>&1 || true
    $CONTAINER_CLI run -d --name "$NAME" -p "$PORT:5432" \
      --tmpfs /var/lib/postgresql/data:rw,size=4g --shm-size=1g \
      -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres \
      docker.io/library/postgres:15-alpine \
      -c fsync=off -c synchronous_commit=off -c full_page_writes=off \
      -c max_connections=400 >/dev/null
    # Wait for it, with a deadline (no endless loop).
    for _ in $(seq 1 60); do
      if $CONTAINER_CLI exec "$NAME" pg_isready -U postgres -q 2>/dev/null; then
        echo "$NAME ready on port $PORT"; exit 0
      fi
      sleep 1
    done
    echo "$NAME did not become ready in 60 s"; $CONTAINER_CLI logs "$NAME" | tail -20; exit 1
    ;;
  down)
    $CONTAINER_CLI rm -f "$NAME" >/dev/null 2>&1 || true
    echo "$NAME removed"
    ;;
  env)
    echo "export DB_HOST=localhost DB_PORT=$PORT DB_USERNAME=postgres DB_PASSWORD=postgres;"
    ;;
  *)
    echo "usage: scripts/test/pg.sh up|down|env"; exit 2
    ;;
esac
