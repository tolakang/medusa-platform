#!/usr/bin/env bash
# Deploy check (TASKS T-10, docs/TEST_STRATEGY.md L9). Plain bash (macOS
# bash 3.2 compatible); needs curl, jq, openssl.
#
#   scripts/test/deploy-check.sh <api-url> <shop-url> [publishable-key]
#   e.g. scripts/test/deploy-check.sh https://api.staging.example.com https://shop.staging.example.com pk_…
#
# Read-only: GET requests only, no sign-in, no cart, no order, so it is safe
# against production too (T-11). Checks:
#   - /health 200 on the API; the TLS certificate is valid (curl verifies
#     it) and has more than 14 days left (https URLs only)
#   - shop home 200, and the first product page it links to 200
#   - with a publishable key: a region, products with a price in it, and the
#     product list with x-medusa-locale: km-KH 200
# Security headers (HSTS, nosniff, frame options) are reported, not failed:
# the storefronts set nosniff and frame options since P1-30; none sets HSTS (F-119).
set -uo pipefail

API="${1:-}"; SHOP="${2:-}"; PK="${3:-}"
[ -n "$API" ] && [ -n "$SHOP" ] || { echo "usage: scripts/test/deploy-check.sh <api-url> <shop-url> [publishable-key]"; exit 2; }
API=${API%/}; SHOP=${SHOP%/}
FAILS=0
ok()   { echo "  ok    $1"; }
bad()  { echo "  FAIL  $1"; FAILS=$((FAILS + 1)); }
note() { echo "  note  $1"; }
get()  { curl -sS -L --max-time 20 -o "$TMP/body" -D "$TMP/head" -w '%{http_code}' "$@" 2>"$TMP/err"; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

echo "deploy-check: $API  $SHOP"

# TLS: days left on each https host's certificate.
for U in "$API" "$SHOP"; do
  case "$U" in https://*) ;; *) note "$U is not https: no TLS check"; continue ;; esac
  H=${U#https://}; H=${H%%/*}
  END=$(echo | openssl s_client -servername "$H" -connect "$H:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  if [ -z "$END" ]; then bad "TLS certificate of $H unreadable"; continue; fi
  ENDS=$(date -j -f "%b %e %T %Y %Z" "$END" +%s 2>/dev/null || date -d "$END" +%s)
  DAYS=$(( (ENDS - $(date +%s)) / 86400 ))
  [ "$DAYS" -gt 14 ] && ok "TLS $H: $DAYS days left" || bad "TLS $H: only $DAYS days left"
done

C=$(get "$API/health"); [ "$C" = 200 ] && ok "API /health 200" || bad "API /health $C $(cat "$TMP/err")"

C=$(get "$SHOP/")
if [ "$C" = 200 ]; then
  ok "shop home 200"
  for HDR in strict-transport-security x-content-type-options x-frame-options; do
    grep -qi "^$HDR:" "$TMP/head" || note "shop has no $HDR header"
  done
  P=$(grep -o 'href="[^"]*/products/[^"]*"' "$TMP/body" | head -1 | cut -d'"' -f2)
  if [ -n "$P" ]; then
    case "$P" in http*) PU="$P" ;; *) PU="$SHOP$P" ;; esac
    C=$(get "$PU"); [ "$C" = 200 ] && ok "product page 200 ($P)" || bad "product page $C ($P)"
  else
    note "no product link on the shop home page (B2B shop, or no products)"
  fi
else
  bad "shop home $C $(cat "$TMP/err")"
fi

if [ -n "$PK" ]; then
  K=(-H "x-publishable-api-key: $PK")
  C=$(get "${K[@]}" "$API/store/regions?limit=1")
  REGION=$(jq -r '.regions[0].id // empty' "$TMP/body" 2>/dev/null)
  [ "$C" = 200 ] && [ -n "$REGION" ] && ok "a region ($REGION)" || bad "store regions $C"
  if [ -n "$REGION" ]; then
    C=$(get "${K[@]}" "$API/store/products?limit=5&region_id=$REGION&fields=id,title,*variants.calculated_price")
    N=$(jq '[.products[]? | select(any(.variants[]?; .calculated_price.calculated_amount != null))] | length' "$TMP/body" 2>/dev/null || echo 0)
    if [ "$C" = 401 ]; then note "store products 401 for guests (B2B shop)"
      # F-232: a wholesale backend with WHOLESALE_REQUIRE_APPROVAL unset approves every
      # company that signs up. The setting can't be read from outside; the
      # backend logs a warning at boot when it is unset.
      note "wholesale: check WHOLESALE_REQUIRE_APPROVAL is set (true: companies wait for approval); the backend logs '[wholesale] WHOLESALE_REQUIRE_APPROVAL is not set' at start when it is not"
    elif [ "$C" = 200 ] && [ "$N" -gt 0 ]; then ok "products with prices ($N of 5)"
    else bad "store products $C, $N with a price"; fi
    C=$(get "${K[@]}" -H "x-medusa-locale: km-KH" "$API/store/products?limit=1")
    case "$C" in 200|401) ok "products with x-medusa-locale: km-KH ($C)" ;; *) bad "products in km-KH $C" ;; esac
  fi
else
  note "no publishable key: Store API checks skipped"
fi

[ "$FAILS" = 0 ] && { echo "deploy-check: PASS"; exit 0; }
echo "deploy-check: FAIL ($FAILS)"; exit 1
