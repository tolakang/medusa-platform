#!/usr/bin/env bash
# Light load test (TASKS T-09, docs/TEST_STRATEGY.md L7). Plain bash
# (macOS bash 3.2 compatible).
#
#   scripts/test/load.sh <category>
#
# Starts and seeds the category's test stack, then runs k6
# (scripts/test/load/store.js) in a container on the stack's network
# against the Store API. Fails when a k6 threshold fails. Summary:
# e2e/results/load-<category>.json.
#
# Env: as stack-smoke.sh; LOAD_VUS (default 10), LOAD_DURATION (default 60s).
set -euo pipefail
cd "$(dirname "$0")/../.."

CAT="${1:-}"
[ -n "$CAT" ] || { echo "usage: scripts/test/load.sh <category>"; exit 2; }
FILE="$CAT/docker-compose.test.yml"
[ -f "$FILE" ] || { echo "no test stack for '$CAT' ($FILE)"; exit 2; }

TAG=load
. scripts/test/lib/stack.sh
K6_IMAGE=docker.io/grafana/k6:1.8.3

stack_start
stack_seed

step "k6: ${LOAD_VUS:-10} users for ${LOAD_DURATION:-60s} on the Store API"
mkdir -p e2e/results
$CONTAINER_CLI run --rm --network "${PROJECT}_default" \
  -v "$PWD/scripts/test/load:/load:ro" -v "$PWD/e2e/results:/out" \
  -e BASE_URL=http://backend:9000 -e PUBLISHABLE_KEY="$PK" \
  -e VUS="${LOAD_VUS:-10}" -e DURATION="${LOAD_DURATION:-60s}" \
  "$K6_IMAGE" run --quiet --summary-export "/out/load-$CAT.json" /load/store.js

step "done"
echo "load: PASS ($CAT, $(( $(date +%s) - T0 )) s)"
