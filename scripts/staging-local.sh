#!/usr/bin/env bash
# Local copy of a Dokploy staging project, on Kiri (docs/STAGING_LOCAL.md).
#
#   scripts/staging-local.sh <category> up                 build and start everything, seed it
#   scripts/staging-local.sh <category> redeploy <service> rebuild one service, the others stay up
#   scripts/staging-local.sh <category> e2e [playwright args]  run e2e/<category> against it
#   scripts/staging-local.sh <category> status | creds | logs <service> | check | compose <args>
#   scripts/staging-local.sh <category> shop-before-backend   storefront deployed before the backend migrated (resets the data)
#   scripts/staging-local.sh <category> extra <name>        category checks that need a step between two runs (marketplace: payout-check, worker-down)
#   scripts/staging-local.sh <category> down               stop, keep volumes and env files
#   scripts/staging-local.sh <category> reset              stop and delete volumes, env files, certs
#
# Services: postgres redis backend worker storefront (pos-app) traefik mailpit
# resend-stub payway-stub (outside-stub). A client app with its own host (the till, the provider portal) is PORTAL_SVC in category.sh.
# Plain bash (macOS bash 3.2). Every wait has a deadline. Kiri only.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"

CAT="${1:-}"
CMD="${2:-}"
[ -n "$CAT" ] && [ -n "$CMD" ] || { sed -n 2,14p "$0" | sed 's/^# \{0,1\}//'; exit 2; }
shift 2
DIR="staging-local/$CAT"
[ -f "$DIR/compose.yml" ] || { echo "no local staging for '$CAT' yet ($DIR/compose.yml)"; exit 2; }
# shellcheck disable=SC1090
. "$DIR/category.sh"
STUBS="${STUBS:-resend-stub payway-stub}"
CLIENTS="${CLIENTS:-storefront}"   # client apps, each its own service (POS has two: storefront, pos-app)

if [ -z "${CONTAINER_CLI:-}" ]; then
  if [ -x "$HOME/.kiri/bin/docker" ]; then CONTAINER_CLI="$HOME/.kiri/bin/docker --context kiri"
  else echo "Kiri not found (~/.kiri/bin/docker). This stack runs on Kiri only."; exit 2; fi
fi
# Docker's compose plugin is a link into Docker.app in ~/.docker/cli-plugins; with Docker.app gone
# (Kiri only) it dangles. Then use the standalone docker-compose through a config dir of our own.
if ! $CONTAINER_CLI compose version >/dev/null 2>&1 && [ -x /usr/local/bin/docker-compose ]; then
  export DOCKER_CONFIG="${TMPDIR:-/tmp}/staging-local-docker-config" COMPOSE_BAKE=false
  mkdir -p "$DOCKER_CONFIG/cli-plugins"
  cp "$HOME/.docker/config.json" "$DOCKER_CONFIG/" 2>/dev/null || true
  rm -rf "$DOCKER_CONFIG/contexts"; cp -R "$HOME/.docker/contexts" "$DOCKER_CONFIG/" 2>/dev/null || true
  ln -sf /usr/local/bin/docker-compose "$DOCKER_CONFIG/cli-plugins/docker-compose"
fi
PROJECT="staging-local-$CAT"
T0=$(date +%s)
step() { echo; echo "---- [staging-local $CAT] $1 ($(( $(date +%s) - T0 )) s)"; }
# --env-file: storefront.env, for the build args' ${...} in compose.yml.
dc() { $CONTAINER_CLI compose -p "$PROJECT" -f "$DIR/compose.yml" --env-file "$DIR/storefront.env" "$@"; }
sql() { dc exec -T -e SQL="$1" postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -Atc "$SQL"' | tr -d '\r'; }
SECRETS="$DIR/secrets.env"

# ---- env files, secrets, certificate ----------------------------------------
secret() { # secret NAME -> value (made once with openssl, kept in secrets.env)
  local v
  v=$(grep "^$1=" "$SECRETS" 2>/dev/null | head -1 | cut -d= -f2- || true)
  if [ -z "$v" ]; then v=$(openssl rand -hex 32); echo "$1=$v" >> "$SECRETS"; fi
  echo "$v"
}

make_env_files() {
  touch "$SECRETS"; chmod 600 "$SECRETS"
  local ex name f n
  for ex in "$DIR"/*.env.example; do
    name=$(basename "$ex" .example); f="$DIR/$name"
    [ -f "$f" ] && continue
    cp "$ex" "$f"
    for n in $(grep -o '{{SECRET:[A-Z_0-9]*}}' "$f" | sort -u | sed 's/{{SECRET://; s/}}//'); do
      sed -i.bak "s|{{SECRET:$n}}|$(secret "$n")|g" "$f"; rm -f "$f.bak"
    done
    sed -i.bak "s|{{RSA_PUBLIC_KEY}}|$(rsa_public_key)|g; s|{{PUBLISHABLE_KEY}}|pk_pending_until_seed|g" "$f"; rm -f "$f.bak"
    chmod 600 "$f"
    echo "made $f"
  done
  secret ADMIN_PASSWORD >/dev/null
}

# The stand-in's refund path ignores the payload; the backend only needs a
# readable RSA public key (PAYWAY_RSA_PUBLIC_KEY, one line of base64).
rsa_public_key() {
  if ! grep -q '^RSA_PUBLIC_KEY=' "$SECRETS"; then
    echo "RSA_PUBLIC_KEY=$(openssl genrsa 1024 2>/dev/null | openssl rsa -pubout 2>/dev/null | grep -v '^-----' | tr -d '\n')" >> "$SECRETS"
  fi
  grep '^RSA_PUBLIC_KEY=' "$SECRETS" | cut -d= -f2-
}

# A CA of our own plus a server certificate for the stack's names. mkcert
# is NOT used: it would add a root CA to the system trust store, which is the
# owner's decision. The CA is trusted only inside the containers
# (NODE_EXTRA_CA_CERTS) and by Playwright (ignoreHTTPSErrors); a browser on
# the Mac shows a certificate warning.
make_certs() {
  local c="$DIR/certs"
  [ -f "$c/server.pem" ] && return 0
  mkdir -p "$c"
  local sans=""
  for h in $HOSTS; do sans="${sans}DNS:$h,"; done
  sans="${sans%,}"
  printf '[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=staging-local CA (local only)\n[v3]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n' > "$c/ca.cnf"
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$c/ca-key.pem" -out "$c/ca.pem" -days 825 -config "$c/ca.cnf" 2>/dev/null
  printf 'basicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=%s\n' "$sans" > "$c/server.cnf"
  openssl req -newkey rsa:2048 -nodes -keyout "$c/server-key.pem" -out "$c/server.csr" -subj "/CN=$CAT.localhost" 2>/dev/null
  openssl x509 -req -in "$c/server.csr" -CA "$c/ca.pem" -CAkey "$c/ca-key.pem" -CAcreateserial -out "$c/server.pem" -days 825 -extfile "$c/server.cnf" 2>/dev/null
  chmod 755 "$c"; chmod 644 "$c"/*.pem
  echo "made a local CA and certificate for: $HOSTS"
}

envval() { grep "^$2=" "$DIR/$1.env" | head -1 | cut -d= -f2-; }

# If an image can't be unpacked, Kiri's daemon needs a restart (memory: kiri-unpack-fix).
kiri_retry() { # kiri_retry <command...>
  local out rc=0
  out=$("$@" 2>&1) || rc=$?
  echo "$out" | tail -40
  if [ "$rc" != 0 ] && echo "$out" | grep -qi "unpack"; then
    echo "image unpack error: restarting the Kiri daemon once"
    launchctl kickstart -k "gui/$(id -u)/dev.kiri.daemon" || true
    sleep 15
    "$@"
  elif [ "$rc" != 0 ]; then
    return "$rc"
  fi
}

ids() { # container ids of the services, to show which ones a redeploy touched
  local s
  for s in $SERVICES; do echo "$s $(dc ps -q "$s" 2>/dev/null | head -1)"; done
}

wait_healthy() { # wait_healthy <service> <seconds>
  local end=$(( $(date +%s) + $2 )) st
  while [ "$(date +%s)" -lt "$end" ]; do
    st=$(dc ps --format '{{.Health}}' "$1" 2>/dev/null | head -1 || true)
    [ "$st" = healthy ] && return 0
    sleep 3
  done
  echo "$1 is not healthy after $2 s"; dc logs --no-color --tail 40 "$1" 2>&1 | cut -c1-300; return 1
}

# ---- commands ---------------------------------------------------------------
do_up() {
  make_env_files; make_certs
  "$ROOT/scripts/staging-local/check-env.sh" "$CAT"
  step "other stacks running (one at a time)"
  $CONTAINER_CLI ps --format '{{.Names}}' | grep -v "^$PROJECT-" || echo "none"
  step "start postgres, redis, mailpit, stand-ins, traefik"
  kiri_retry dc up -d --wait --wait-timeout 180 postgres redis mailpit $STUBS traefik
  step "build the backend image (first build 5-10 minutes)"
  kiri_retry dc build backend
  step "start backend (migrations) and worker (deadline 600 s)"
  dc up -d backend
  wait_healthy backend 600
  dc up -d --wait --wait-timeout 300 worker
  step "seed (runbook Step 3)"
  cat_seed
  step "clients: $CLIENTS (the shop's build args carry the publishable key)"
  do_storefront
  step "done"
  do_creds
}

do_storefront() {
  local c
  for c in $CLIENTS; do
    kiri_retry dc build "$c"
    dc up -d --no-deps --force-recreate "$c"
    wait_healthy "$c" 240
  done
}

do_redeploy() {
  local svc="${1:-}"
  case " $SERVICES " in *" $svc "*) ;; *) echo "redeploy: one of: $SERVICES"; exit 2 ;; esac
  step "redeploy $svc alone"
  local before after
  before=$(ids)
  case " $CLIENTS " in
    *" $svc "*) kiri_retry dc build "$svc"; dc up -d --no-deps --force-recreate "$svc"; wait_healthy "$svc" 600 ;;
    *)
      case "$svc" in backend|worker) kiri_retry dc build backend ;; esac  # one image for both, like the runbook's two apps
      dc up -d --no-deps --force-recreate "$svc"
      case "$svc" in backend) wait_healthy "$svc" 600 ;; esac ;;
  esac
  after=$(ids)
  echo "$before" | while read -r s id; do
    now=$(echo "$after" | awk -v s="$s" '$1==s{print $2}')
    if [ "$s" = "$svc" ]; then echo "  $s: redeployed"
    elif [ "$id" = "$now" ]; then echo "  $s: unchanged"
    else echo "  $s: CHANGED ($id -> $now)"; fi
  done
}

# The shop deployed first, before the backend exists or has migrated (a first
# deploy in the wrong order, or a backend that is still migrating): the shop
# must answer, not hang, and recover once the backend is up.
do_shop_before_backend() {
  do_reset
  make_env_files; make_certs
  step "start postgres, redis, traefik; deploy the shop only (no backend, no key yet)"
  dc up -d --wait --wait-timeout 180 postgres redis mailpit traefik
  do_storefront
  local p code bad=0
  for p in /favicon.ico / /$SHOP_CC /$SHOP_CC/account /$SHOP_CC/forgot-password; do
    code=$(curl -sk -m 25 -o /dev/null -w '%{http_code}' "https://shop.$CAT.localhost$p" || true)
    echo "  shop $p -> $code (backend not deployed)"
    [ "$code" = "000" ] && bad=1
  done
  if [ -n "${PORTAL_SVC:-}" ]; then
    for p in $PORTAL_PATHS; do
      code=$(curl -sk -m 25 -o /dev/null -w '%{http_code}' "https://$PORTAL_HOST.$CAT.localhost$p" || true)
      echo "  $PORTAL_HOST $p -> $code (backend not deployed)"
      [ "$code" = "000" ] && bad=1
    done
  fi
  [ "$bad" = 0 ] || { echo "the shop hung or refused while the backend was missing"; exit 1; }
  step "now the backend: migrations, worker, seed, and the shop rebuilt with the key"
  do_up
  for p in /favicon.ico /$SHOP_CC/account; do
    code=$(curl -sk -m 25 -o /dev/null -w '%{http_code}' "https://shop.$CAT.localhost$p" || true)
    echo "  shop $p -> $code (backend up)"
  done
}

do_down() { dc --profile e2e down --remove-orphans; echo "stopped; volumes kept"; }

do_reset() {
  dc --profile e2e down -v --remove-orphans || true
  rm -f "$DIR"/*.env "$DIR"/.seeded
  rm -rf "$DIR/certs"
  echo "volumes, env files and certificates deleted"
}

do_creds() {
  local till=""
  if [ -n "${PORTAL_SVC:-}" ]; then till="Portal    https://$PORTAL_HOST.$CAT.localhost  (${PORTAL_NOTE:-staff and partners are invited in the admin})"; fi
  cat <<EOF

Shop      https://shop.$CAT.localhost
${till:+$till
}Admin     https://api.$CAT.localhost/app   ($ADMIN_EMAIL, password in $SECRETS: ADMIN_PASSWORD)
Mailpit   https://mail.$CAT.localhost
PayWay    https://payway.$CAT.localhost (stand-in)
The certificate is not trusted by this Mac (see docs/STAGING_LOCAL.md): accept the warning.
EOF
}

do_status() { dc ps -a --format 'table {{.Service}}\t{{.State}}\t{{.Health}}'; }

do_e2e() {
  local pk files="$CAT/"
  # Files or folders as the first arguments narrow the run, e.g.
  #   e2e wholesale/pages.spec.ts --project=desktop
  case "${1:-}" in ""|-*) ;; *) files="" ;; esac
  pk=$(grep '^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=' "$DIR/storefront.env" | cut -d= -f2-)
  step "Playwright (e2e/$CAT against the local staging, desktop + phone)"
  rm -rf e2e/report e2e/results
  # shellcheck disable=SC2046
  dc --profile e2e run --rm -T $(cat_e2e_env "$pk") e2e \
    sh -c 'npm install -g --silent "$(node -p "require(\"./package.json\").packageManager")" && pnpm install --frozen-lockfile --reporter=silent && pnpm exec playwright test "$@"' \
    sh $files "$@"
}

case "$CMD" in
  up) do_up ;;
  redeploy) do_redeploy "$@" ;;
  down) do_down ;;
  reset) do_reset ;;
  e2e) do_e2e "$@" ;;
  status) do_status ;;
  creds) do_creds ;;
  check) "$ROOT/scripts/staging-local/check-env.sh" "$CAT" ;;
  shop-before-backend) do_shop_before_backend ;;
  extra) if type cat_extra >/dev/null 2>&1; then cat_extra "$@"; else echo "$CAT has no extra steps"; exit 2; fi ;;
  compose) dc "$@" ;;   # any docker compose command on this stack
  logs) dc logs --no-color --tail "${LINES_TAIL:-100}" "$@" ;;
  *) echo "unknown command '$CMD'"; exit 2 ;;
esac
