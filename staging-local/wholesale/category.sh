# Wholesale parts of scripts/staging-local.sh (sourced; plain bash 3.2).
SERVICES="postgres redis backend worker storefront traefik mailpit resend-stub payway-stub"
STUBS="resend-stub payway-stub"
HOSTS="api.wholesale.localhost shop.wholesale.localhost mail.wholesale.localhost payway.wholesale.localhost api.resend.com"
ADMIN_EMAIL="admin@staging-local.test"
SHOP_CC="kh"

# Runbook Step 3: admin user, region by hand (here: staging-seed.js), seed-b2b
# (channel + publishable key) with demo-pricing. Then the key goes to the
# storefront's build args.
cat_seed() {
  if [ -z "$(sql "select 1 from \"user\" where email = '$ADMIN_EMAIL'")" ]; then
    dc exec -T backend docker-entrypoint.sh medusa user -e "$ADMIN_EMAIL" -p "$(secret ADMIN_PASSWORD)"
  fi
  dc exec -T backend sh -c "cat > /app/src/scripts/staging-seed.js" < "$DIR/seed/staging-seed.js"
  dc exec -T backend docker-entrypoint.sh medusa exec ./src/scripts/staging-seed.js
  dc exec -T backend docker-entrypoint.sh medusa exec ./src/scripts/seed-b2b.js demo-pricing
  local pk
  pk=$(sql "select token from api_key where type = 'publishable' and revoked_at is null and title = 'Wholesale storefront' order by created_at desc limit 1")
  [ -n "$pk" ] || { echo "no publishable key for the Wholesale channel after seed-b2b"; exit 1; }
  sed -i.bak "s|^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=.*|NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=$pk|" "$DIR/storefront.env"; rm -f "$DIR/storefront.env.bak"
  echo "publishable key written to $DIR/storefront.env"
}

# -e flags for the Playwright container.
cat_e2e_env() {
  echo "-e PK=$1 -e STOREFRONT_URL=https://shop.wholesale.localhost -e ADMIN_URL=https://api.wholesale.localhost" \
    "-e ADMIN_EMAIL=$ADMIN_EMAIL -e ADMIN_PASSWORD=$(secret ADMIN_PASSWORD)" \
    "-e MAILPIT_URL=http://mailpit:8025 -e PAYWAY_URL=https://payway.wholesale.localhost" \
    "-e E2E_COUNTRY=kh -e E2E_CURRENCY=usd -e E2E_CATEGORY=wholesale -e E2E_WORKERS=${E2E_WORKERS:-2}"
}
