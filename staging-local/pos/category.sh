# POS parts of scripts/staging-local.sh (sourced; plain bash 3.2).
SERVICES="postgres redis backend worker storefront pos-app traefik mailpit resend-stub payway-stub outside-stub"
CLIENTS="storefront pos-app"   # built and started after the seed; each its own service
STUBS="resend-stub payway-stub outside-stub"
HOSTS="api.pos.localhost shop.pos.localhost till.pos.localhost mail.pos.localhost payway.pos.localhost api.resend.com api.telegram.org challenges.cloudflare.com"
ADMIN_EMAIL="admin@staging-local.test"
SHOP_CC="kh"
# The till: service, host, pages checked before the backend exists (scripts/staging-local.sh).
PORTAL_SVC="pos-app"
PORTAL_HOST="till"
PORTAL_PATHS="/api/health /login /forgot-password /"

# Runbook Step 3: admin user, seed.js (Cambodia shop), seed-initial-data.js
# and seed-demo-products.js (the same data the browser tests use), then Step 7.A
# through the admin API: 10 pieces of SHIRT-L-BLACK at Phnom Penh. ABA PayWay is
# added to the Cambodia region (the runbook did not say so before F-255). The
# publishable key of the seed's Default Sales Channel goes to the shop's build args.
cat_seed() {
  if [ -z "$(sql "select 1 from \"user\" where email = '$ADMIN_EMAIL'")" ]; then
    dc exec -T backend docker-entrypoint.sh medusa user -e "$ADMIN_EMAIL" -p "$(secret ADMIN_PASSWORD)"
  fi
  local s
  # The runbook runs these once; seed-initial-data.js stops on a second run (its Europe region's
  # countries are taken), so `up` on a stack that kept its volumes seeds nothing again.
  if [ -z "$(sql "select 1 from product where handle = 't-shirt' limit 1")" ]; then
    for s in seed seed-initial-data seed-demo-products; do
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
  # Runbook Step 7.A: stock at Phnom Penh for SHIRT-L-BLACK (the till sells from there).
  local iid lid
  iid=$(sql "select ii.id from inventory_item ii where ii.sku = 'SHIRT-L-BLACK' limit 1")
  lid=$(sql "select id from stock_location where name = 'Phnom Penh' limit 1")
  if [ -n "$iid" ] && [ -n "$lid" ] && [ -z "$(sql "select 1 from inventory_level where inventory_item_id = '$iid' and location_id = '$lid' and deleted_at is null")" ]; then
    curl -sk -m 30 -X POST "https://api.$CAT.localhost/admin/inventory-items/$iid/location-levels" -H "authorization: Bearer $tok" -H 'content-type: application/json' \
      -d "{\"location_id\":\"$lid\",\"stocked_quantity\":10}" -o /dev/null -w 'stock SHIRT-L-BLACK at Phnom Penh: %{http_code}\n'
  fi
  # Runbook 8.3 style: the customer bot's webhook (the stand-in Telegram keeps it).
  dc exec -T backend docker-entrypoint.sh medusa exec ./src/scripts/telegram-set-webhook.js "https://api.$CAT.localhost/telegram/webhook" 2>&1 | grep -a "Telegram webhook\|rror" || true
  local pk
  pk=$(sql "select token from api_key where type = 'publishable' and revoked_at is null order by created_at asc limit 1")
  [ -n "$pk" ] || { echo "no publishable key after seeding"; exit 1; }
  sed -i.bak "s|^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=.*|NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=$pk|" "$DIR/storefront.env"; rm -f "$DIR/storefront.env.bak"
  echo "publishable key written to $DIR/storefront.env"
}

# -e flags for the Playwright container.
cat_e2e_env() {
  echo "-e PK=$1 -e CATEGORY=pos -e STOREFRONT_URL=https://shop.pos.localhost -e PORTAL_URL=https://till.pos.localhost -e ADMIN_URL=https://api.pos.localhost" \
    "-e ADMIN_EMAIL=$ADMIN_EMAIL -e ADMIN_PASSWORD=$(secret ADMIN_PASSWORD)" \
    "-e MAILPIT_URL=http://mailpit:8025 -e PAYWAY_URL=https://payway.pos.localhost -e TELEGRAM_STUB=https://api.telegram.org -e TELEGRAM_WEBHOOK_SECRET=$(secret TELEGRAM_WEBHOOK_SECRET) -e REVALIDATE_SECRET=$(secret REVALIDATE_SECRET)" \
    "-e E2E_WORKER_IP=1 -e E2E_WORKERS=${E2E_WORKERS:-2}"
}
