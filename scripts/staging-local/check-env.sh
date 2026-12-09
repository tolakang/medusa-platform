#!/usr/bin/env bash
# Fails if a variable the runbook lists is missing from the local staging's env
# files (docs/STAGING_LOCAL.md). Reads the variable names from the category's
# DOKPLOY_STAGING.md (the first code block of each env section) and compares
# them with staging-local/<category>/<service>.env, or the committed
# <service>.env.example when the env file isn't made yet. No values are printed.
#
#   scripts/staging-local/check-env.sh wholesale|ecommerce|pos|booking-services|marketplace|reseller
set -euo pipefail
cd "$(dirname "$0")/../.."
CAT="${1:-wholesale}"
RUNBOOK="$CAT/DOKPLOY_STAGING.md"
DIR="staging-local/$CAT"
[ -f "$RUNBOOK" ] || { echo "no runbook $RUNBOOK"; exit 2; }

# names_in <start regex> <end regex> [all]: variable names of the first fenced
# block between the line matching start and the line matching end (all blocks
# when the third argument is "all": ecommerce lists the Phase 1 variables in a
# second block).
names_in() {
  awk -v s="$1" -v e="$2" -v all="${3:-}" '
    $0 ~ s { on = 1; next }
    on && $0 ~ e { exit }
    on && index($0, "```") > 0 { if (inblock) { if (all == "all") { inblock = 0; next } exit } inblock = 1; next }
    on && inblock && /^ *[A-Z][A-Z0-9_]*=/ { sub(/=.*/, ""); gsub(/ /, ""); print }
  ' "$RUNBOOK"
}

envfile() { if [ -f "$DIR/$1.env" ]; then echo "$DIR/$1.env"; else echo "$DIR/$1.env.example"; fi; }

FAIL=0
check() { # check <service> <names...>
  local svc="$1" f n; shift
  f=$(envfile "$svc")
  [ -f "$f" ] || { echo "MISSING FILE for $svc: $f"; FAIL=1; return; }
  for n in "$@"; do
    grep -q "^$n=" "$f" || { echo "MISSING in $f: $n (the runbook lists it)"; FAIL=1; }
  done
  echo "$svc: $# runbook variables checked in $f"
}

case "$CAT" in
  ecommerce)
    # 2.5 (backend, all blocks), 3.2 (worker: the backend's list plus 3 lines), 4.2 / 4.3 (shop).
    BACKEND=$(names_in '^### 2[.]5 Environment variables' '^### 2[.]6 Domain' all)
    WORKER_EXTRA=$(names_in '^### 3[.]2 Environment' '^### 3[.]3 Swarm')
    BUILD=$(names_in '^### 4[.]2 Build Time Arguments' '^### 4[.]3 Environment Variables')
    RUNTIME=$(names_in '^### 4[.]3 Environment Variables' '^### 4[.]4 Domain')
    ;;
  pos)
    # Step 2.B (backend, plus its optional extras block), 4.B (worker), 5.B / 5.C (shop), 6.B (till).
    BACKEND=$(names_in '^### B\. Environment variables' '^### C\. Domain and Swarm settings' all)
    WORKER_EXTRA=$(names_in '^### B\. Environment$' '^### C\. Swarm')
    BUILD=$(names_in '^### B\. Build Time Arguments' '^### C\. Environment Variables')
    RUNTIME=$(names_in '^### C\. Environment Variables [(]runtime[)]' '^### D\. Domain')
    TILL=$(names_in '^2\. [*][*]Environment Variables:[*][*]' '^### C\. Domain and Swarm')
    ;;
  booking-services|marketplace|reseller)
    # Step 2.B (backend, plus its optional extras block), 5b.D (the portal's variables on the backend),
    # 4.B (worker), 5.B / 5.C (shop), 5b.B (provider portal).
    BACKEND="$(names_in '^### B\. Environment variables' '^### C\. Domain' all)
$(names_in '^### D\. Tell the backend about it' '^### E\. Deploy')"
    WORKER_EXTRA=$(names_in '^### B\. Environment$' '^### C\. Swarm')
    BUILD=$(names_in '^### B\. Build Time Arguments' '^### C\. Environment Variables')
    RUNTIME=$(names_in '^### C\. Environment Variables [(]runtime[)]' '^### D\. Domain')
    TILL=$(names_in '^### B\. Environment Variables [(]runtime; no build' '^### C\. Domain')
    ;;
  *)
    # Step 2.B (backend), Step 4.B (worker: the backend's list plus its three lines).
    BACKEND=$(names_in '^### B\. Environment variables' '^### C\. Domain')
    WORKER_EXTRA=$(names_in '^### B\. Environment$' '^### C\. Swarm')
    # Step 5.B (build args) and 5.C (runtime) of the shop.
    BUILD=$(names_in '^### B\. Build Time Arguments' '^### C\. Environment Variables')
    RUNTIME=$(names_in '^### C\. Environment Variables [(]runtime[)]' '^### D\. Domain')
    ;;
esac
[ -n "$BACKEND" ] || { echo "could not read the backend variables from $RUNBOOK"; exit 2; }
[ -n "$BUILD" ] && [ -n "$RUNTIME" ] || { echo "could not read the storefront variables from $RUNBOOK"; exit 2; }
# shellcheck disable=SC2086
check backend $BACKEND
# shellcheck disable=SC2086
check worker $BACKEND $WORKER_EXTRA
# shellcheck disable=SC2086
check storefront $BUILD $RUNTIME
if [ "$CAT" = pos ]; then
  [ -n "${TILL:-}" ] || { echo "could not read the till's variables from $RUNBOOK"; exit 2; }
  # shellcheck disable=SC2086
  check pos-app $TILL
fi
if [ "$CAT" = booking-services ] || [ "$CAT" = marketplace ] || [ "$CAT" = reseller ]; then
  [ -n "${TILL:-}" ] || { echo "could not read the portal's variables from $RUNBOOK"; exit 2; }
  # shellcheck disable=SC2086
  case "$CAT" in marketplace) check vendor-portal $TILL ;; reseller) check seller-portal $TILL ;; *) check provider-portal $TILL ;; esac
fi

# An env file must not hold a placeholder that was never filled in.
for f in "$DIR"/*.env; do
  [ -f "$f" ] || continue
  if grep -q '{{' "$f"; then echo "UNFILLED placeholder in $f"; FAIL=1; fi
done
[ "$FAIL" = 0 ] && echo "env check: OK" || { echo "env check: FAILED"; exit 1; }
