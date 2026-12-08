# Ecommerce parts of scripts/staging-local.sh (sourced; plain bash 3.2).
SERVICES="postgres redis backend worker storefront traefik mailpit resend-stub payway-stub outside-stub"
STUBS="resend-stub payway-stub outside-stub"
HOSTS="api.ecommerce.localhost shop.ecommerce.localhost mail.ecommerce.localhost payway.ecommerce.localhost api.resend.com api.telegram.org challenges.cloudflare.com accounts.google.com oauth2.googleapis.com www.googleapis.com"
ADMIN_EMAIL="admin@staging-local.test"
SHOP_CC="kh"

# Runbook 2.9 and 2.10: admin user, seed.js (Cambodia shop), seed-initial-data.js
# and seed-demo-products.js (optional demo data, the same the browser tests
# use), then 8.2.2 by hand: ABA PayWay added to the Cambodia region. The
# publishable key of the seed's Default Sales Channel goes to the build args.
cat_seed() {
  if [ -z "$(sql "select 1 from \"user\" where email = '$ADMIN_EMAIL'")" ]; then
    dc exec -T backend docker-entrypoint.sh medusa user -e "$ADMIN_EMAIL" -p "$(secret ADMIN_PASSWORD)"
  fi
  local s
  for s in seed seed-initial-data seed-demo-products; do
    dc exec -T backend docker-entrypoint.sh medusa exec "./src/scripts/$s.js"
  done
  local tok rid
  tok=$(curl -sk -m 30 -X POST "https://api.$CAT.localhost/auth/user/emailpass" -H 'content-type: application/json' \
    -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$(secret ADMIN_PASSWORD)\"}" | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
  [ -n "$tok" ] || { echo "admin sign-in failed"; exit 1; }
  rid=$(sql "select id from region where name = 'Cambodia' limit 1")
  curl -sk -m 30 -X POST "https://api.$CAT.localhost/admin/regions/$rid" -H "authorization: Bearer $tok" -H 'content-type: application/json' \
    -d '{"payment_providers":["pp_system_default","pp_payway_payway"]}' -o /dev/null -w 'region payment providers: %{http_code}\n'
  # Runbook 8.3: the customer bot's webhook (the stand-in Telegram keeps it).
  dc exec -T backend docker-entrypoint.sh medusa exec ./src/scripts/telegram-set-webhook.js "https://api.$CAT.localhost/telegram/webhook" 2>&1 | grep -a "Telegram webhook\|rror" || true
  local pk
  pk=$(sql "select token from api_key where type = 'publishable' and revoked_at is null order by created_at asc limit 1")
  [ -n "$pk" ] || { echo "no publishable key after seeding"; exit 1; }
  sed -i.bak "s|^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=.*|NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=$pk|" "$DIR/storefront.env"; rm -f "$DIR/storefront.env.bak"
  echo "publishable key written to $DIR/storefront.env"
}

# -e flags for the Playwright container.
cat_e2e_env() {
  echo "-e PK=$1 -e CATEGORY=ecommerce -e STOREFRONT_URL=https://shop.ecommerce.localhost -e ADMIN_URL=https://api.ecommerce.localhost" \
    "-e ADMIN_EMAIL=$ADMIN_EMAIL -e ADMIN_PASSWORD=$(secret ADMIN_PASSWORD)" \
    "-e MAILPIT_URL=http://mailpit:8025 -e PAYWAY_URL=https://payway.ecommerce.localhost -e TELEGRAM_STUB=https://api.telegram.org -e TELEGRAM_WEBHOOK_SECRET=$(secret TELEGRAM_WEBHOOK_SECRET) -e REVALIDATE_SECRET=$(secret REVALIDATE_SECRET)" \
    "-e E2E_WORKER_IP=1 -e E2E_WORKERS=${E2E_WORKERS:-2}"
}
