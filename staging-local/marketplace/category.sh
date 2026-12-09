# Marketplace parts of scripts/staging-local.sh (sourced; plain bash 3.2).
SERVICES="postgres redis backend worker storefront vendor-portal traefik mailpit resend-stub payway-stub outside-stub"
CLIENTS="storefront vendor-portal"   # built and started after the seed; each its own service
STUBS="resend-stub payway-stub outside-stub"
HOSTS="api.marketplace.localhost shop.marketplace.localhost vendors.marketplace.localhost mail.marketplace.localhost payway.marketplace.localhost api.resend.com api.telegram.org challenges.cloudflare.com accounts.google.com oauth2.googleapis.com www.googleapis.com"
ADMIN_EMAIL="admin@staging-local.test"
SHOP_CC="kh"
# The vendor portal (runbook Step 5b): service, host, pages checked before the backend exists.
PORTAL_SVC="vendor-portal"
PORTAL_HOST="vendors"
PORTAL_PATHS="/login /forgot-password /"
PORTAL_NOTE="vendors sign up there; the admin approves them"

# Runbook Step 3: admin user, seed.js (Cambodia shop), seed-initial-data.js (the demo catalog the
# browser tests use). Skipped when the demo data exists (the volumes were kept). Then ABA PayWay is
# added to the Cambodia region (3.D) through the admin API, the customer bot's webhook is set, and
# the publishable key goes into the shop's build args.
cat_seed() {
  if [ -z "$(sql "select 1 from \"user\" where email = '$ADMIN_EMAIL'")" ]; then
    dc exec -T backend docker-entrypoint.sh medusa user -e "$ADMIN_EMAIL" -p "$(secret ADMIN_PASSWORD)"
  fi
  local s
  if [ -z "$(sql "select 1 from product where handle = 't-shirt' limit 1")" ]; then
    for s in seed seed-initial-data; do
      dc exec -T backend docker-entrypoint.sh medusa exec "./src/scripts/$s.js"
    done
  else
    echo "demo data already seeded (volumes kept): seed scripts skipped"
  fi
  local tok rid
  tok=$(curl -sk -m 30 -X POST "https://api.$CAT.localhost/auth/user/emailpass" -H 'content-type: application/json' \
    -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$(secret ADMIN_PASSWORD)\"}" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
  [ -n "$tok" ] || { echo "admin sign-in failed"; exit 1; }
  rid=$(sql "select id from region where name = 'Cambodia' limit 1")
  curl -sk -m 30 -X POST "https://api.$CAT.localhost/admin/regions/$rid" -H "authorization: Bearer $tok" -H 'content-type: application/json' \
    -d '{"payment_providers":["pp_system_default","pp_payway_payway"]}' -o /dev/null -w 'region payment providers: %{http_code}\n'
  # The customer bot's webhook (the stand-in Telegram keeps it).
  dc exec -T backend docker-entrypoint.sh medusa exec ./src/scripts/telegram-set-webhook.js "https://api.$CAT.localhost/telegram/webhook" 2>&1 | grep -a "Telegram webhook\|rror" || true
  local pk
  pk=$(sql "select token from api_key where type = 'publishable' and revoked_at is null order by created_at asc limit 1")
  [ -n "$pk" ] || { echo "no publishable key after seeding"; exit 1; }
  sed -i.bak "s|^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=.*|NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=$pk|" "$DIR/storefront.env"; rm -f "$DIR/storefront.env.bak"
  echo "publishable key written to $DIR/storefront.env"
}

# -e flags for the Playwright container.
cat_e2e_env() {
  echo "-e PK=$1 -e CATEGORY=marketplace -e STOREFRONT_URL=https://shop.marketplace.localhost -e PORTAL_URL=https://vendors.marketplace.localhost -e ADMIN_URL=https://api.marketplace.localhost" \
    "-e ADMIN_EMAIL=$ADMIN_EMAIL -e ADMIN_PASSWORD=$(secret ADMIN_PASSWORD)" \
    "-e MAILPIT_URL=http://mailpit:8025 -e PAYWAY_URL=https://payway.marketplace.localhost -e TELEGRAM_STUB=https://api.telegram.org -e TELEGRAM_WEBHOOK_SECRET=$(secret TELEGRAM_WEBHOOK_SECRET) -e REVALIDATE_SECRET=$(secret REVALIDATE_SECRET)" \
    "-e E2E_WORKER_IP=1 -e E2E_WORKERS=${E2E_WORKERS:-2}"
}

# Two runbook steps that need something done between two test runs (e2e/marketplace/two-phase.spec.ts):
#   payout-check   6.F: make two vendors' fulfilled, captured orders (prepare), move their commissions
#                  into last month in SQL, run the payout job once, then check and pay the payouts (verify)
#   worker-down    6.H: stop the worker, pay an order with PayWay's webhook alone (prepare), start the
#                  worker, check each vendor gets its order (verify)
two_phase() { # two_phase <name> <phase>
  local pk
  pk=$(grep '^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=' "$DIR/storefront.env" | cut -d= -f2-)
  # shellcheck disable=SC2046
  dc --profile e2e run --rm -T $(cat_e2e_env "$pk") -e TWO_PHASE="$1" -e PHASE="$2" e2e \
    sh -c 'npm install -g --silent "$(node -p "require(\"./package.json\").packageManager")" && pnpm install --frozen-lockfile --reporter=silent && pnpm exec playwright test marketplace/two-phase.spec.ts --project=desktop' \
    || { echo "two-phase $1 $2 failed"; return 1; }
}

cat_extra() {
  case "${1:-}" in
    payout-check)
      step "6.F prepare: two vendors, one order, fulfilled and captured"
      two_phase payout prepare
      local ids
      ids=$(sed -n 's/.*"childIds":\[\("[^]]*"\)\].*/\1/p' e2e/two-phase-payout.json | tr -d '"' | sed "s/,/','/g")
      [ -n "$ids" ] || { echo "no child order ids in e2e/two-phase-payout.json"; return 1; }
      step "6.F: move this test's commissions into last month (SQL), run the payout job once"
      sql "update vendor_commission set created_at = created_at - interval '1 month' where order_id in ('$ids')"
      dc cp "$DIR/payout.js" backend:/tmp/payout.js
      dc exec -T backend docker-entrypoint.sh medusa exec /tmp/payout.js 2>&1 | grep -a "phase\|rror\|payouts" || true
      step "6.F verify: one payout per vendor, amount = total - commission, Mark paid, the portal shows it"
      two_phase payout verify
      rm -f e2e/two-phase-payout.json ;;
    worker-down)
      step "6.H setup: two vendors (the worker sends their confirmation mails, so it runs now)"
      two_phase worker-down setup || return 1
      step "6.H: stop the worker"
      dc stop worker
      two_phase worker-down prepare || { dc start worker; return 1; }
      step "6.H: start the worker; the lost-looking event must be delivered"
      dc start worker
      two_phase worker-down verify
      rm -f e2e/two-phase-worker-down.json ;;
    *) echo "extra: payout-check | worker-down"; return 2 ;;
  esac
}
