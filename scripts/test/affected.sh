#!/usr/bin/env bash
# Which apps a change touches (TASKS T-02, docs/TEST_STRATEGY.md §4.6).
# Plain bash (macOS bash 3.2 compatible). Used by CI and locally.
#
#   scripts/test/affected.sh <base-ref>     apps changed since the merge base
#   scripts/test/affected.sh --all          every app
#   scripts/test/affected.sh --files <f>…   apps touched by the given paths
#
# Prints one app per line (e.g. ecommerce/backend), from scripts/test/ci-apps.txt.
# Rules, first match wins:
#   *.md, .claude/**, .mcp.json, .gitignore, .build-plan.sha256,
#   <category>/docker-compose.local.yml          -> nothing (docs, local only;
#                                                   guard still runs)
#   <category>/<app>/**                          -> that app
#   <category>/docker-compose.test.yml           -> that category's backend
#                                                   (its stack smoke)
#   e2e/<category>/**                            -> that category's storefront
#   e2e/** (shared files)                        -> every storefront with
#                                                   browser tests
#   packages/<pkg>/**                            -> every app whose package.json
#                                                   depends on that package
#   anything else (scripts/**, .github/**, root manifests and lockfile,
#   .dockerignore, unknown files)                -> every app (safe default)
set -euo pipefail
cd "$(dirname "$0")/../.."

APPS=$(grep -vE '^[[:space:]]*(#|$)' scripts/test/ci-apps.txt | awk '{print $1}')

case "${1:-}" in
  "") echo "usage: scripts/test/affected.sh <base-ref> | --all | --files <path>…"; exit 2 ;;
  --all) echo "$APPS"; exit 0 ;;
  --files) shift; FILES=$(printf '%s\n' "$@") ;;
  *) FILES=$(git diff --name-only "$1"...HEAD) ;;
esac

OUT=""
add() { OUT="$OUT
$1"; }

for F in $FILES; do
  case "$F" in
    *.md|.claude/*|.mcp.json|.gitignore|.build-plan.sha256|*/docker-compose.local.yml) continue ;;
  esac
  HIT=""
  for A in $APPS; do
    case "$F" in "$A"/*) add "$A"; HIT=1 ;; esac
  done
  [ -n "$HIT" ] && continue
  case "$F" in
    e2e/*/*)
      C=$(echo "$F" | cut -d/ -f2)
      if echo "$APPS" | grep -qx "$C/storefront"; then add "$C/storefront"; continue; fi
      ;;
  esac
  case "$F" in
    e2e/*)
      for D in e2e/*/; do
        C=$(basename "$D")
        echo "$APPS" | grep -qx "$C/storefront" && add "$C/storefront"
      done
      continue
      ;;
    */docker-compose.test.yml)
      B="${F%/docker-compose.test.yml}/backend"
      echo "$APPS" | grep -qx "$B" && { add "$B"; continue; }
      ;;
  esac
  case "$F" in
    packages/*/*)
      PKG_DIR=$(echo "$F" | cut -d/ -f1-2)
      PKG=$(node -p "require('./$PKG_DIR/package.json').name" 2>/dev/null || true)
      if [ -z "$PKG" ]; then echo "$APPS"; exit 0; fi
      for A in $APPS; do
        grep -q "\"$PKG\"" "$A/package.json" 2>/dev/null && add "$A"
      done
      ;;
    *)
      # Not inside one app: it may affect all of them.
      echo "$APPS"; exit 0
      ;;
  esac
done

# Keep ci-apps.txt order, no duplicates.
for A in $APPS; do
  echo "$OUT" | grep -qx "$A" && echo "$A"
done
exit 0
