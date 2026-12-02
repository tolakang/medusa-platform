#!/usr/bin/env bash
# Verify gate: docs/DEV_FLOW.md Gates 1, 3, 4 (+ Gate 2 via the test runner / image
# smoke). Plain bash (macOS bash 3.2 compatible). Runs per app.
#
#   scripts/verify.sh <category | category/app | all> [--image]
#   scripts/verify.sh <category/backend> --http-shard <i>/<n>
#
# Backend integration tests need Postgres (the test runner creates and drops
# its own database, runs migrations and boots the app, MEDUSA_SKILL §10):
#   DB_HOST DB_PORT DB_USERNAME DB_PASSWORD   (defaults: localhost 5432 postgres "")
#
# --image   also build each app's image with $CONTAINER_CLI (default:
#           `docker` on the PATH, else Kiri's ~/.kiri/bin/docker; locally docker
#           is Kiri). If VERIFY_DATABASE_URL is set (reachable from
#           the container), the backend image is started in server mode and
#           GET /health must return 200 (fresh-or-upgrade DB, safe migrate).
#           Optional: VERIFY_DOCKER_NETWORK (e.g. "host" on Linux CI).
#
# --http-shard i/n   backends only: install, build the shared packages, then
#           run only part i of n of the HTTP integration tests (Jest --shard).
#           CI runs the parts as parallel jobs (DEV_FLOW §10).
# VERIFY_SKIP_HTTP=1  skip the HTTP integration tests (CI runs them in the
#           shard jobs instead).
# VERIFY_HTTP_SHARDS=n  split the HTTP tests into n parts (default 2), each a
#           fresh Node process.
# VERIFY_HTTP_PARALLEL=1  run those parts at the same time (local machines
#           with spare cores; each spec file already gets its own database).
#           Each part's output is printed when it ends. TASKS T-01.
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET="${1:-}"
[ -n "$TARGET" ] || { echo "usage: scripts/verify.sh <category|category/app|all> [--image]"; exit 2; }
IMAGE=0; HTTP_SHARD=""
case "${2:-}" in
  --image) IMAGE=1 ;;
  --http-shard) HTTP_SHARD="${3:-}"
    case "$HTTP_SHARD" in [0-9]*/[0-9]*) ;; *) echo "--http-shard needs i/n, e.g. 1/4"; exit 2 ;; esac ;;
  "") ;;
  *) echo "unknown option: $2"; exit 2 ;;
esac

if [ -z "${CONTAINER_CLI:-}" ]; then
  if command -v docker >/dev/null 2>&1; then CONTAINER_CLI=docker
  elif [ -x "$HOME/.kiri/bin/docker" ]; then CONTAINER_CLI="$HOME/.kiri/bin/docker"
  else echo "no container engine: install Kiri (or set CONTAINER_CLI)"; exit 2; fi
fi

list_deployables() {
  for dir in */backend */storefront */*-portal */pos-app; do
    [ -f "$dir/package.json" ] || continue
    case "$TARGET" in
      all) echo "$dir" ;;
      */*) [ "$dir" = "$TARGET" ] && echo "$dir" ;;
      *) case "$dir" in "$TARGET"/*) echo "$dir" ;; esac ;;
    esac
  done
  # A non-matching last folder leaves a false `[ … ]` as the loop's status;
  # under `set -e` that would abort the caller's $(…) (seen when pos/pos-app
  # became the last app). "No match" is checked by the caller.
  return 0
}

step() { echo; echo "---- [$1] $2"; }

DEPLOYABLES=$(list_deployables)
[ -n "$DEPLOYABLES" ] || { echo "no apps with package.json for '$TARGET'"; exit 1; }

# Clients must build without a backend; the starter aborts without a key.
: "${NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY:=pk_verify_placeholder}"
export NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY

for D in $DEPLOYABLES; do
  NAME=$(echo "$D" | tr '/' '-')
  step "$D" "install (frozen lockfile)"
  (cd "$D" && pnpm install --frozen-lockfile)

  # Apps that use the shared core (BUILD_PLAN.md §4) import its built output:
  # build it first, and run its own unit tests (§4.5).
  if grep -q '"@medusa-platform/medusa-core"' "$D/package.json"; then
    step "$D" "shared core: build + unit tests (packages/medusa-core)"
    (cd packages/medusa-core && pnpm build && pnpm test:unit)
  fi

  # Apps that use the client-safe place list (BUILD_PLAN.md §4.6) import its
  # built output too: build it first and run its unit tests.
  if grep -q '"@medusa-platform/kh-locations"' "$D/package.json"; then
    step "$D" "client-safe package: build + unit tests (packages/kh-locations)"
    (cd packages/kh-locations && pnpm install --frozen-lockfile && pnpm build && pnpm test:unit)
  fi

  if [ -n "$HTTP_SHARD" ]; then
    case "$D" in */backend) ;; *) echo "--http-shard is for backends only ($D)"; exit 2 ;; esac
    step "$D" "tests: http part $HTTP_SHARD (real Postgres)"
    (cd "$D" && pnpm test:integration:http --shard="$HTTP_SHARD")
    continue
  fi

  step "$D" "build"
  (cd "$D" && pnpm build)

  step "$D" "typecheck"
  (cd "$D" && pnpm typecheck)

  # Storefronts: ESLint errors fail the gate, warnings are reported only
  # (eslint exits non-zero on errors alone without --max-warnings).
  case "$D" in
    */storefront)
      if grep -q '"lint":' "$D/package.json"; then
        step "$D" "lint (errors fail, warnings don't)"
        (cd "$D" && pnpm lint)
      fi
      ;;
  esac

  case "$D" in
    */backend)
      if [ "${VERIFY_SKIP_HTTP:-0}" = 1 ]; then
        step "$D" "tests: unit, modules (http runs in the shard jobs)"
        (cd "$D" && pnpm test:unit && pnpm test:integration:modules)
      else
      step "$D" "tests: unit, modules, http (real Postgres)"
      # HTTP tests in VERIFY_HTTP_SHARDS halves (default 2), each a fresh Node
      # process: one process for every spec ran out of heap on the CI runner
      # (Booking, P3-21). Jest 29 --shard splits the spec files.
      SHARDS="${VERIFY_HTTP_SHARDS:-2}"
      (cd "$D" && pnpm test:unit && pnpm test:integration:modules)
      if [ "${VERIFY_HTTP_PARALLEL:-0}" = 1 ]; then
        step "$D" "http tests: $SHARDS parts at the same time"
        LOGDIR=$(mktemp -d); PIDS=""; T0=$(date +%s)
        for i in $(seq 1 "$SHARDS"); do
          (cd "$D" && pnpm test:integration:http --shard="$i/$SHARDS") >"$LOGDIR/$i.log" 2>&1 &
          PIDS="$PIDS $!"
        done
        FAILED=""; i=0
        for P in $PIDS; do
          i=$((i + 1))
          if wait "$P"; then R=ok; else R=FAILED; FAILED="$FAILED $i"; fi
          echo "---- part $i/$SHARDS: $R"; cat "$LOGDIR/$i.log"
        done
        rm -rf "$LOGDIR"
        echo "http tests: $(( $(date +%s) - T0 )) s for $SHARDS parts"
        [ -z "$FAILED" ] || { echo "http tests FAILED in part(s):$FAILED"; exit 1; }
      else
        (cd "$D" && for i in $(seq 1 "$SHARDS"); do pnpm test:integration:http --shard="$i/$SHARDS" || exit 1; done)
      fi
      fi
      ;;
    *)
      # Clients with their own unit tests (e.g. pos/pos-app, TASKS P2-10).
      if grep -q '"test":' "$D/package.json"; then
        step "$D" "tests: unit"
        (cd "$D" && pnpm test)
      fi
      ;;
  esac

  if [ "$IMAGE" = 1 ]; then
    step "$D" "image build ($CONTAINER_CLI)"
    # Apps in the root workspace (no pnpm-workspace.yaml of their own) build
    # from the repo root, like Dokploy's Docker Context Path "." (BUILD_PLAN
    # §5.3); apps not moved yet build from their own folder.
    if [ -f "$D/pnpm-workspace.yaml" ]; then CTX=("$D"); else CTX=(-f "$D/Dockerfile" .); fi
    case "$D" in
      */backend) $CONTAINER_CLI build -t "$NAME:verify" "${CTX[@]}" ;;
      # Clients: the key is a build-time ARG (BUILD_PLAN §7.2); the starter's
      # check-env-variables.js aborts the build without it.
      *) $CONTAINER_CLI build -t "$NAME:verify" \
           --build-arg NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY="$NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY" "${CTX[@]}" ;;
    esac

    case "$D" in
      */backend)
        if [ -n "${VERIFY_DATABASE_URL:-}" ]; then
          step "$D" "image smoke: server mode, migrate (safe flags), /health"
          NET_ARGS=""; PORT_ARGS="-p 19000:9000"; URL="http://localhost:19000/health"
          if [ -n "${VERIFY_DOCKER_NETWORK:-}" ]; then
            NET_ARGS="--network $VERIFY_DOCKER_NETWORK"
            [ "$VERIFY_DOCKER_NETWORK" = host ] && PORT_ARGS="" && URL="http://localhost:9000/health"
          fi
          CID=$($CONTAINER_CLI run -d $NET_ARGS $PORT_ARGS \
            -e DATABASE_URL="$VERIFY_DATABASE_URL" -e DATABASE_SSL="${VERIFY_DATABASE_SSL:-false}" \
            -e JWT_SECRET=verify -e COOKIE_SECRET=verify \
            -e STORE_CORS=http://localhost -e ADMIN_CORS=http://localhost -e AUTH_CORS=http://localhost \
            -e MEDUSA_WORKER_MODE=server "$NAME:verify")
          CODE=000
          for _ in $(seq 1 60); do
            sleep 3
            CODE=$(curl -s -o /dev/null -w '%{http_code}' "$URL" || true)
            [ "$CODE" = 200 ] && break
            [ "$($CONTAINER_CLI inspect -f '{{.State.Running}}' "$CID")" = true ] || break
          done
          # The admin is served by the same image (DEV_FLOW Gate 4).
          APP=000
          if [ "$CODE" = 200 ]; then
            APP=$(curl -s -o /dev/null -w '%{http_code}' "${URL%/health}/app/" || true)
          fi
          $CONTAINER_CLI logs "$CID" 2>&1 | grep -E "entrypoint|timed out|error" | tail -5 || true
          $CONTAINER_CLI rm -f "$CID" >/dev/null
          [ "$CODE" = 200 ] || { echo "image smoke FAILED: /health=$CODE"; exit 1; }
          [ "$APP" = 200 ] || { echo "image smoke FAILED: /app/=$APP"; exit 1; }
          echo "image smoke ok: /health=200, /app/=200"

          # Worker mode on the migrated database: it must start and keep
          # running (no HTTP to check; REVIEW_FIXES T2).
          step "$D" "image smoke: worker mode keeps running"
          WID=$($CONTAINER_CLI run -d $NET_ARGS \
            -e DATABASE_URL="$VERIFY_DATABASE_URL" -e DATABASE_SSL="${VERIFY_DATABASE_SSL:-false}" \
            -e JWT_SECRET=verify -e COOKIE_SECRET=verify \
            -e STORE_CORS=http://localhost -e ADMIN_CORS=http://localhost -e AUTH_CORS=http://localhost \
            -e MEDUSA_WORKER_MODE=worker -e DISABLE_MEDUSA_ADMIN=true -e RUN_MIGRATIONS=false \
            -e PORT=9001 "$NAME:verify")
          sleep 25
          RUNNING=$($CONTAINER_CLI inspect -f '{{.State.Running}}' "$WID" 2>/dev/null || echo false)
          $CONTAINER_CLI logs "$WID" 2>&1 | grep -iE "worker|error" | tail -3 || true
          $CONTAINER_CLI rm -f "$WID" >/dev/null
          [ "$RUNNING" = true ] || { echo "image smoke FAILED: worker exited"; exit 1; }
          echo "image smoke ok: worker running"
        else
          echo "(skip image smoke: set VERIFY_DATABASE_URL)"
        fi
        ;;
      *)
        # Clients: the standalone server starts from the image and answers
        # (server.js at the standalone root, F-010; REVIEW_FIXES T2). Any
        # HTTP answer counts: there is no backend here.
        step "$D" "image smoke: the client server answers"
        CPORT=3000; case "$D" in */storefront) CPORT=8000 ;; esac
        NET_ARGS=""; PORT_ARGS="-p 18080:$CPORT"; CURL="http://localhost:18080/favicon.ico"
        if [ "${VERIFY_DOCKER_NETWORK:-}" = host ]; then
          NET_ARGS="--network host"; PORT_ARGS=""; CURL="http://localhost:$CPORT/favicon.ico"
        fi
        CID=$($CONTAINER_CLI run -d $NET_ARGS $PORT_ARGS \
          -e COOKIE_SECRET=verify-cookie-secret-0123456789 "$NAME:verify")
        CODE=000
        for _ in $(seq 1 20); do
          sleep 2
          CODE=$(curl -s -o /dev/null -w '%{http_code}' "$CURL" || true)
          case "$CODE" in 2??|3??|4??) break ;; esac
          [ "$($CONTAINER_CLI inspect -f '{{.State.Running}}' "$CID")" = true ] || break
        done
        $CONTAINER_CLI logs "$CID" 2>&1 | tail -3 || true
        $CONTAINER_CLI rm -f "$CID" >/dev/null
        case "$CODE" in
          2??|3??|4??) echo "image smoke ok: the server answers ($CODE)" ;;
          *) echo "image smoke FAILED: no answer from the client image ($CODE)"; exit 1 ;;
        esac
        ;;
    esac
  fi
done

echo; echo "verify: PASS ($TARGET)"
