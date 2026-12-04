#!/usr/bin/env bash
# Upgrade test (TASKS T-07, docs/TEST_STRATEGY.md L6): the "upgrade path"
# half of DEV_FLOW Gate 2. Plain bash (macOS bash 3.2 compatible).
#
#   scripts/test/upgrade.sh <category> [base-ref]     (default origin/main)
#
# 1. Builds the backend image of <base-ref> (from a temporary git worktree),
#    starts the test stack with it, seeds it and runs that version's stack
#    smoke checks (which place an order).
# 2. Takes a snapshot of the data: orders, line items, customers, products,
#    variants, stock levels, reservations, payments.
# 3. Starts the image of this checkout on the same database. Its entrypoint
#    migrates with the safe flags only (`db:migrate --execute-safe-links
#    --execute-safe-search`, docker-entrypoint.sh); a migration that needs
#    more fails the start.
# 4. Checks /health, that the snapshot is unchanged, and runs this version's
#    stack smoke checks (a new order on the upgraded database).
#
# Env: as stack-smoke.sh; UPGRADE_BASE_IMAGE (skip building the base image).
set -euo pipefail
cd "$(dirname "$0")/../.."

CAT="${1:-}"
BASE="${2:-origin/main}"
[ -n "$CAT" ] || { echo "usage: scripts/test/upgrade.sh <category> [base-ref]"; exit 2; }
FILE="$CAT/docker-compose.test.yml"
[ -f "$FILE" ] && [ -f "scripts/test/smoke/$CAT.mjs" ] || { echo "no test stack for '$CAT' ($FILE)"; exit 2; }
git rev-parse --verify -q "$BASE^{commit}" >/dev/null || { echo "unknown base ref '$BASE' (git fetch?)"; exit 2; }

TAG=upgrade
. scripts/test/lib/stack.sh
NEW_IMAGE="$CAT-backend:smoke"
OLD_IMAGE="${UPGRADE_BASE_IMAGE:-$CAT-backend:upgrade-base}"

# The base version's files: a worktree for the image build, its smoke checks
# kept in a temporary folder for step 1.
TMP=$(mktemp -d)
step "base version: $BASE ($(git rev-parse --short "$BASE"))"
# A base older than the smoke checks (added 2026-12-02) uses today's.
if git cat-file -e "$BASE:scripts/test/smoke/$CAT.mjs" 2>/dev/null; then
  git archive "$BASE" scripts/test/smoke | tar -x -C "$TMP"
else
  step "base version has no smoke checks for $CAT: using today's"
  mkdir -p "$TMP/scripts/test" && cp -R scripts/test/smoke "$TMP/scripts/test/"
fi
if [ -z "${UPGRADE_BASE_IMAGE:-}" ]; then
  WT="$TMP/worktree"
  git worktree add -q --detach "$WT" "$BASE"
  step "build the base backend image"
  $CONTAINER_CLI build -q -t "$OLD_IMAGE" -f "$WT/$CAT/backend/Dockerfile" "$WT" >/dev/null \
    || { git worktree remove --force "$WT"; rm -rf "$TMP"; exit 1; }
  git worktree remove --force "$WT"
fi
step "build the new backend image"
SMOKE_IMAGE="$NEW_IMAGE" compose build backend

smoke() { # <smoke dir>
  compose --profile smoke run --rm -T -v "$1:/smoke:ro" \
    -e PUBLISHABLE_KEY="$PK" -e ADMIN_EMAIL="$ADMIN_EMAIL" -e ADMIN_PASSWORD="$ADMIN_PASSWORD" \
    smoke node "$CAT.mjs"
}

# Data that an upgrade must not change: counts and a checksum per table.
snapshot() {
  for Q in \
    "order|id, status, display_id::text, currency_code, email" \
    "order_line_item|id, title, quantity::text, unit_price::text" \
    "customer|id, email" \
    "product|id, handle, status" \
    "product_variant|id, sku" \
    "inventory_level|id, stocked_quantity::text, reserved_quantity::text" \
    "reservation_item|id, quantity::text" \
    "payment|id, amount::text, currency_code"; do
    T=${Q%%|*}; C=${Q#*|}
    echo "$T: $(stack_sql "select count(*) || ' ' || coalesce(md5(string_agg(concat_ws(':', $C), ',' order by id)), '-') from \"$T\" where deleted_at is null")"
  done
}

# 1. The base version, seeded, with an order.
export SMOKE_IMAGE="$OLD_IMAGE"
stack_start
stack_seed
step "base version's smoke checks (places an order)"
smoke "$TMP/scripts/test/smoke"
rm -rf "$TMP"

# 2. Snapshot.
step "snapshot"
BEFORE=$(snapshot)
echo "$BEFORE"
MIGRATIONS_BEFORE=$(stack_sql "select count(*) from mikro_orm_migrations")

# 3. The new image on the same database (stack_cleanup still removes it all).
step "upgrade: new image on the same database (deadline 300 s)"
export SMOKE_IMAGE="$NEW_IMAGE"
compose stop worker backend
compose up -d --wait --wait-timeout 300 --no-deps backend
compose up -d --wait --wait-timeout 300 --no-deps worker
compose logs --no-color backend 2>&1 | grep -E "Running database migrations|db:migrate|Migrat" | cut -c1-200 | head -20 || true
echo "migrations recorded: $MIGRATIONS_BEFORE -> $(stack_sql "select count(*) from mikro_orm_migrations")"

# 4. Same data, and the new version works on it.
step "data unchanged after the upgrade"
AFTER=$(snapshot)
if [ "$BEFORE" != "$AFTER" ]; then
  echo "data changed by the upgrade:"
  diff <(echo "$BEFORE") <(echo "$AFTER") || true
  exit 1
fi
echo "unchanged: $(echo "$AFTER" | wc -l | tr -d ' ') tables"

step "new version's smoke checks on the upgraded database"
smoke "$PWD/scripts/test/smoke"

step "done"
echo "upgrade: PASS ($CAT, $BASE -> working tree, $(( $(date +%s) - T0 )) s)"
