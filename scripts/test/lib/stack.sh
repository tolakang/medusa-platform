# Shared by scripts/test/stack-smoke.sh and scripts/test/e2e.sh (TASKS T-03..T-05).
# Source it after setting CAT, FILE and TAG ("stack-smoke" / "e2e").
# Plain bash (macOS bash 3.2 compatible). Every wait has a deadline.

if [ -z "${CONTAINER_CLI:-}" ]; then
  if command -v docker >/dev/null 2>&1; then CONTAINER_CLI=docker
  elif [ -x "$HOME/.kiri/bin/docker" ]; then CONTAINER_CLI="$HOME/.kiri/bin/docker"
  else echo "no container engine: install Kiri (or set CONTAINER_CLI)"; exit 2; fi
fi

PROJECT="$TAG-$CAT-$$"
ADMIN_EMAIL=smoke@example.com
ADMIN_PASSWORD="smoke-$$-$(date +%s)"
export SMOKE_IMAGE="${SMOKE_IMAGE:-$CAT-backend:smoke}"
compose() { $CONTAINER_CLI compose -p "$PROJECT" -f "$FILE" "$@"; }
T0=$(date +%s)
step() { echo; echo "---- [$TAG $CAT] $1 ($(( $(date +%s) - T0 )) s)"; }

# On exit: print logs if it failed, then remove the stack (unless SMOKE_KEEP=1).
LOG_SERVICES="backend worker postgres redis"
stack_cleanup() {
  RC=$?
  if [ "$RC" != 0 ]; then
    step "FAILED: last log lines per service"
    for S in $LOG_SERVICES; do
      echo "== $S"; compose logs --no-color --tail 40 "$S" 2>&1 | cut -c1-300 || true
    done
  fi
  if [ "${SMOKE_KEEP:-0}" = 1 ]; then
    echo "stack kept: $CONTAINER_CLI compose -p $PROJECT -f $FILE down -v"
  else
    compose --profile smoke --profile e2e down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  exit "$RC"
}
trap stack_cleanup EXIT INT TERM

# Build (unless SMOKE_IMAGE is given), start Postgres, Redis, server and worker.
stack_start() {
  if [ "$SMOKE_IMAGE" = "$CAT-backend:smoke" ]; then
    step "build the backend image"
    compose build backend
  fi
  step "start Postgres, Redis, server, worker (deadline 300 s)"
  compose up -d --wait --wait-timeout 300 postgres redis backend worker
}

# Seed, create the admin user, and set PK to the shop's publishable key.
# Wholesale (B2B starter): demo catalog, then its own channel and key
# (seed-b2b, the newest key). Booking: also the services demo
# (seed-booking-demo: one service per booking kind, used by the browser tests).
stack_seed() {
  step "seed and admin user"
  case "$CAT" in
    wholesale) SEEDS="seed-initial-data seed-b2b"; KEY_ORDER=desc ;;
    booking-services) SEEDS="seed seed-initial-data seed-booking-demo"; KEY_ORDER=asc ;;
    *)         SEEDS="seed seed-initial-data";     KEY_ORDER=asc ;;
  esac
  for S in $SEEDS; do
    compose exec -T backend docker-entrypoint.sh medusa exec "./src/scripts/$S.js"
  done
  compose exec -T backend docker-entrypoint.sh medusa user -e "$ADMIN_EMAIL" -p "$ADMIN_PASSWORD"
  PK=$(stack_sql "select token from api_key where type = 'publishable' and revoked_at is null order by created_at $KEY_ORDER limit 1")
  [ -n "$PK" ] || { echo "no publishable key after seeding"; exit 1; }
}

# Run one SQL statement in the stack's database; prints the result.
stack_sql() {
  compose exec -T -e SQL="$1" postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -Atc "$SQL"' | tr -d '\r'
}
