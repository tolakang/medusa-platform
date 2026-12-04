#!/usr/bin/env bash
# CI matrices for the apps a change touches (TASKS T-02).
#
#   scripts/test/ci-matrix.sh <base-ref | --all>
#
# Prints five lines for $GITHUB_OUTPUT:
#   verify=["ecommerce/backend","ecommerce/storefront",…]
#   http=[{"backend":"ecommerce/backend","shard":"1/2"},…]
#   smoke=["ecommerce",…]   categories whose backend is affected and that
#                           have a stack smoke (<category>/docker-compose.test.yml)
#   e2e=["ecommerce",…]     categories where any app (backend, storefront,
#                           portal, POS app) is affected and that have browser
#                           tests (e2e/<category>/)
#   upgrade=["ecommerce",…] categories whose database can change: the PR
#                           touches the backend's migrations, links or
#                           dependencies, the shared core / version catalog, or upgrade.sh
#                           (TASKS T-07, scripts/test/upgrade.sh). [] for --all.
# Each is [] when nothing is affected. HTTP-test parts come from
# scripts/test/ci-apps.txt.
set -euo pipefail
cd "$(dirname "$0")/../.."

AFFECTED=$(scripts/test/affected.sh "$1")

V=""; H=""; S=""; E=""
for A in $AFFECTED; do
  V="$V,\"$A\""
  N=$(awk -v a="$A" '$1 == a {print $2}' scripts/test/ci-apps.txt)
  case "$A" in
    */backend) C=${A%/backend}
      [ -f "$C/docker-compose.test.yml" ] && [ -f "scripts/test/smoke/$C.mjs" ] && S="$S,\"$C\"" ;;
  esac
  case "$A" in
    */*) C=${A%/*} # backend, storefront and the portal / POS app: their browser tests
      if [ -d "e2e/$C" ] && ! echo "$E" | grep -q "\"$C\""; then E="$E,\"$C\""; fi ;;
  esac
  case "$N" in
    ''|-) ;;
    *) for i in $(seq 1 "$N"); do H="$H,{\"backend\":\"$A\",\"shard\":\"$i/$N\"}"; done ;;
  esac
done
echo "verify=[${V#,}]"
echo "http=[${H#,}]"
echo "smoke=[${S#,}]"
echo "e2e=[${E#,}]"

U=""
if [ "$1" != "--all" ]; then
  CHANGED=$(git diff --name-only "$(git merge-base "$1" HEAD)" HEAD)
  for C in $(echo "$S" | tr -d '"' | tr ',' ' '); do
    if echo "$CHANGED" | grep -qE "^($C/backend/(src/.*/migrations/|src/links/|package\.json$|pnpm-lock\.yaml$|Dockerfile$|docker-entrypoint\.sh$)|packages/medusa-core/|pnpm-workspace\.yaml$|scripts/test/upgrade\.sh$)"; then
      U="$U,\"$C\""
    fi
  done
fi
echo "upgrade=[${U#,}]"
