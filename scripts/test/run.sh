#!/usr/bin/env bash
# Local test orchestrator (TASKS T-08, docs/TEST_STRATEGY.md §4.1): one
# command runs layers L0–L5 (optionally L6) for a category on Kiri, with the
# parallelism picked from the engine's CPUs and memory so it never swaps.
# Plain bash (macOS bash 3.2 compatible).
#
#   scripts/test/run.sh <category> [--upgrade] [--from L<n>] [--only L<n>]
#
#   L0 guardrails      scripts/guard.sh <category>
#   L1–L3 gates        scripts/verify.sh <category> --image (typecheck, lint,
#                      unit, HTTP integration on the fast test Postgres, images)
#   L4 stack smoke     scripts/test/stack-smoke.sh <category>
#   L5 browser E2E     scripts/test/e2e.sh <category>
#   L6 upgrade         scripts/test/upgrade.sh <category>   (with --upgrade)
#
# KIRI_JOBS  parallel HTTP test parts (default min(cpus/2, mem_gb/3.5), ≥ 1).
# Stops at the first failing layer; prints a timing table at the end.
set -euo pipefail
cd "$(dirname "$0")/../.."

CAT="${1:-}"; shift || true
[ -n "$CAT" ] && [ -d "$CAT" ] || { echo "usage: scripts/test/run.sh <category> [--upgrade] [--from L<n>] [--only L<n>]"; exit 2; }
UPGRADE=0; FROM=0; ONLY=""
while [ $# -gt 0 ]; do
  case "$1" in
    --upgrade) UPGRADE=1 ;;
    --from) FROM="${2#L}"; shift ;;
    --only) ONLY="${2#L}"; shift ;;
    *) echo "unknown option: $1"; exit 2 ;;
  esac
  shift
done

if [ -z "${CONTAINER_CLI:-}" ]; then
  if [ -x "$HOME/.kiri/bin/docker" ]; then CONTAINER_CLI="$HOME/.kiri/bin/docker"
  elif command -v docker >/dev/null 2>&1; then CONTAINER_CLI=docker
  else echo "no container engine: install Kiri (or set CONTAINER_CLI)"; exit 2; fi
fi
export CONTAINER_CLI

# Engine health first (TEST_STRATEGY §3): a broken engine looks like test failures.
if [ -x "$HOME/.kiri/bin/kiri" ]; then
  "$HOME/.kiri/bin/kiri" doctor >/dev/null 2>&1 || {
    echo "kiri doctor failed: fix the engine first (image unpack errors: restart dev.kiri.daemon)"; exit 1; }
fi

# Budget: CPUs and total memory of the engine's VM, not the Mac (the engine
# reports no free memory; run one category at a time, TEST_STRATEGY §4.1).
read -r CPUS MEM <<<"$($CONTAINER_CLI info --format '{{.NCPU}} {{.MemTotal}}')"
MEM_GB10=$(( MEM / 107374182 ))          # memory in tenths of a GB
BY_CPU=$(( CPUS / 2 )); BY_MEM=$(( MEM_GB10 / 35 ))
JOBS=$(( BY_CPU < BY_MEM ? BY_CPU : BY_MEM )); [ "$JOBS" -ge 1 ] || JOBS=1
JOBS="${KIRI_JOBS:-$JOBS}"
echo "engine: $CPUS CPUs, $(( MEM_GB10 / 10 )).$(( MEM_GB10 % 10 )) GB -> $JOBS parallel HTTP test parts"

has_stack() { [ -f "$CAT/docker-compose.test.yml" ] && [ -f "scripts/test/smoke/$CAT.mjs" ]; }
has_e2e() { [ -d "e2e/$CAT" ]; }
want() { # <n>
  if [ -n "$ONLY" ]; then [ "$1" = "$ONLY" ]; else [ "$1" -ge "$FROM" ]; fi
}

T0=$(date +%s); SUMMARY=""; PG_UP=0
finish() {
  RC=$?
  [ "$PG_UP" = 1 ] && scripts/test/pg.sh down >/dev/null 2>&1 || true
  echo; echo "==== run.sh $CAT"
  printf "%b" "$SUMMARY"
  [ "$RC" = 0 ] && echo "PASS ($(( $(date +%s) - T0 )) s)" || echo "FAIL ($(( $(date +%s) - T0 )) s)"
}
trap finish EXIT

layer() { # <name> <command...>
  NAME="$1"; shift
  echo; echo "==== $NAME"
  S=$(date +%s)
  if "$@"; then SUMMARY="$SUMMARY  ok    $NAME ($(( $(date +%s) - S )) s)\n"
  else SUMMARY="$SUMMARY  FAIL  $NAME ($(( $(date +%s) - S )) s)\n"; exit 1; fi
}

gates() {
  # Remove it at the end only if this run started it.
  [ -n "$($CONTAINER_CLI ps -q -f name='^medusa-test-pg$')" ] || PG_UP=1
  scripts/test/pg.sh up
  eval "$(scripts/test/pg.sh env)"
  VERIFY_HTTP_PARALLEL=1 VERIFY_HTTP_SHARDS="$JOBS" scripts/verify.sh "$CAT" --image
}

want 0 && layer "L0 guardrails" scripts/guard.sh "$CAT"
want 1 || want 2 || want 3 && layer "L1-L3 gates (verify --image)" gates
if has_stack; then
  want 4 && layer "L4 stack smoke" scripts/test/stack-smoke.sh "$CAT"
  if has_e2e; then want 5 && layer "L5 browser E2E" scripts/test/e2e.sh "$CAT"
  else SUMMARY="$SUMMARY  skip  L5 (no e2e/$CAT)\n"; fi
  if [ "$UPGRADE" = 1 ] && want 6; then layer "L6 upgrade" scripts/test/upgrade.sh "$CAT"; fi
else
  SUMMARY="$SUMMARY  skip  L4-L6 (no test stack for $CAT)\n"
fi
