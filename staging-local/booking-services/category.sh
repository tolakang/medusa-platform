# Booking-services parts of scripts/staging-local.sh (sourced; plain bash 3.2).
SERVICES="postgres redis backend worker storefront provider-portal traefik mailpit resend-stub payway-stub outside-stub"
CLIENTS="storefront provider-portal"   # built and started after the seed; each its own service
STUBS="resend-stub payway-stub outside-stub"
HOSTS="api.booking-services.localhost shop.booking-services.localhost providers.booking-services.localhost mail.booking-services.localhost payway.booking-services.localhost api.resend.com api.telegram.org challenges.cloudflare.com accounts.google.com oauth2.googleapis.com www.googleapis.com"
ADMIN_EMAIL="admin@staging-local.test"
SHOP_CC="kh"
# The provider portal (runbook Step 5b): service, host, pages checked before the backend exists.
PORTAL_SVC="provider-portal"
PORTAL_HOST="providers"
PORTAL_PATHS="/login /forgot-password /"

# Runbook Step 3: admin user, seed.js (Cambodia, USD + KHR, Phnom Penh), seed-booking-demo.js (one
# service for every booking kind). seed-initial-data.js is NOT run: this shop is booking-only (P3-19).
# Both seeds are skipped when the demo data exists (the volumes were kept: F-259 pattern). Then ABA
# PayWay is added to the Cambodia region (3.D) through the admin API, the two Telegram webhooks are
# set, and the publishable key goes into the shop's build args.
cat_seed() {
  if [ -z "$(sql "select 1 from \"user\" where email = '$ADMIN_EMAIL'")" ]; then
    dc exec -T backend docker-entrypoint.sh medusa user -e "$ADMIN_EMAIL" -p "$(secret ADMIN_PASSWORD)"
  fi
  local s
  if [ -z "$(sql "select 1 from product where handle = 'haircut' limit 1")" ]; then
    for s in seed seed-booking-demo; do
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
  # Runbook 6b.8 and 8.3 style: both Telegram webhooks (the stand-in keeps them).
  dc exec -T backend docker-entrypoint.sh medusa exec ./src/scripts/telegram-set-webhook.js "https://api.$CAT.localhost/telegram/webhook" 2>&1 | grep -a "Telegram\|webhook\|rror" || true
  dc exec -T backend docker-entrypoint.sh medusa exec ./src/scripts/telegram-set-staff-webhook.js "https://api.$CAT.localhost/telegram/staff-webhook" 2>&1 | grep -a "Telegram\|webhook\|rror" || true
  local pk
  pk=$(sql "select token from api_key where type = 'publishable' and revoked_at is null order by created_at asc limit 1")
  [ -n "$pk" ] || { echo "no publishable key after seeding"; exit 1; }
  sed -i.bak "s|^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=.*|NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=$pk|" "$DIR/storefront.env"; rm -f "$DIR/storefront.env.bak"
  echo "publishable key written to $DIR/storefront.env"
}

# -e flags for the Playwright container.
cat_e2e_env() {
  echo "-e PK=$1 -e CATEGORY=booking-services -e STOREFRONT_URL=https://shop.booking-services.localhost -e PORTAL_URL=https://providers.booking-services.localhost -e ADMIN_URL=https://api.booking-services.localhost" \
    "-e ADMIN_EMAIL=$ADMIN_EMAIL -e ADMIN_PASSWORD=$(secret ADMIN_PASSWORD)" \
    "-e MAILPIT_URL=http://mailpit:8025 -e PAYWAY_URL=https://payway.booking-services.localhost -e TELEGRAM_STUB=https://api.telegram.org -e TELEGRAM_WEBHOOK_SECRET=$(secret TELEGRAM_WEBHOOK_SECRET) -e TELEGRAM_STAFF_WEBHOOK_SECRET=$(secret TELEGRAM_STAFF_WEBHOOK_SECRET) -e REVALIDATE_SECRET=$(secret REVALIDATE_SECRET)" \
    "-e E2E_WORKER_IP=1 -e E2E_WORKERS=${E2E_WORKERS:-2}"
}
