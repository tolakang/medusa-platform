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

TAG=stack-smoke
. scripts/test/lib/stack.sh

stack_start
stack_seed

step "smoke checks ($CHECKS)"
compose --profile smoke run --rm -T \
  -e PUBLISHABLE_KEY="$PK" -e ADMIN_EMAIL="$ADMIN_EMAIL" -e ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  smoke node "$CAT.mjs"

step "done"
echo "stack-smoke: PASS ($CAT, $(( $(date +%s) - T0 )) s)"
