#!/usr/bin/env bash
# Browser tests (TASKS T-05, docs/TEST_STRATEGY.md L5). Plain bash.
#
#   scripts/test/e2e.sh <category> [playwright args…]
#   e.g. scripts/test/e2e.sh ecommerce --grep @smoke
#
# Starts <category>/docker-compose.test.yml (production images, Redis,
# worker, storefront), seeds it, sets the publishable key's token to the
# value the storefront image was built with, then runs Playwright
# (e2e/<category>/: storefront and admin, desktop and phone) in a container inside the stack's
# network. Report: e2e/report/; traces, screenshots and videos of failures:
# e2e/results/. Always removes the stack.
#
# Env: as stack-smoke.sh; E2E_STOREFRONT_IMAGE (skip the storefront build),
# E2E_WORKERS (Playwright workers, default 2).
set -euo pipefail
cd "$(dirname "$0")/../.."

CAT="${1:-}"
[ -n "$CAT" ] || { echo "usage: scripts/test/e2e.sh <category> [playwright args…]"; exit 2; }
shift
FILE="$CAT/docker-compose.test.yml"
[ -f "$FILE" ] && [ -d "e2e/$CAT" ] || { echo "no browser tests for '$CAT' yet (e2e/$CAT)"; exit 2; }
grep -q '^  storefront:' "$FILE" || { echo "$FILE has no storefront service"; exit 2; }

TAG=e2e
. scripts/test/lib/stack.sh
LOG_SERVICES="storefront portal backend worker"
export E2E_STOREFRONT_IMAGE="${E2E_STOREFRONT_IMAGE:-$CAT-storefront:e2e}"

if [ "$E2E_STOREFRONT_IMAGE" = "$CAT-storefront:e2e" ]; then
  step "build the storefront image"
  compose --profile e2e build storefront
fi
stack_start
stack_seed

# The storefront image was built with pk_e2e_<category> (compose file), so
# give the seeded key that token. Test database only.
step "publishable key for the storefront"
KEY="pk_e2e_$(echo "$CAT" | tr '-' '_')"
stack_sql "update api_key set token = '$KEY' where token = '$PK'" >/dev/null
[ "$(stack_sql "select count(*) from api_key where token = '$KEY'")" = 1 ] || { echo "could not set the key"; exit 1; }

step "start the storefront (deadline 180 s)"
compose --profile e2e up -d --wait --wait-timeout 180 storefront
# Categories with a portal or POS app (TASKS T-06c): it runs in the
# storefront's network on port 3000.
if grep -q '^  portal:' "$FILE"; then
  step "build and start the portal (deadline 180 s)"
  [ -n "${E2E_PORTAL_IMAGE:-}" ] || compose --profile e2e build portal
  compose --profile e2e up -d --wait --wait-timeout 180 portal
fi

step "Playwright (e2e/$CAT, desktop + phone)"
rm -rf e2e/report e2e/results
compose --profile e2e run --rm -T -e E2E_WORKERS="${E2E_WORKERS:-2}" \
  -e CATEGORY="$CAT" -e ADMIN_URL=http://backend:9000 -e ADMIN_EMAIL="$ADMIN_EMAIL" -e ADMIN_PASSWORD="$ADMIN_PASSWORD" e2e \
  sh -c 'npm install -g --silent "$(node -p "require(\"./package.json\").packageManager")" && pnpm install --frozen-lockfile --reporter=silent && pnpm exec playwright test "$@"' \
  sh "$CAT/" "$@"

step "done"
echo "e2e: PASS ($CAT, $(( $(date +%s) - T0 )) s)"
