// Shared stack smoke for the shop categories (TASKS T-03, T-04;
// docs/TEST_STRATEGY.md L4). Each <category>.mjs sets SMOKE options and
// imports this file. ecommerce, pos, booking-services, reseller and
// marketplace are copies of the ecommerce shop, so they share these checks.
// Plain Node 22 (fetch), no packages. Run by scripts/test/stack-smoke.sh
// inside the test stack's network.
//
// The steps follow the checkout acceptance test that passes in CI
// (ecommerce/backend/integration-tests/http/checkout-acceptance.spec.ts),
// but against the production images with Redis and a separate worker.
// Admin sign-in: POST /auth/user/emailpass returns { token }
// (docs.medusajs.com/resources/commerce-modules/auth/authentication-route#login-route).
//
// Env: BACKEND_URL, PUBLISHABLE_KEY, ADMIN_EMAIL, ADMIN_PASSWORD.
// globalThis.SMOKE (from <category>.mjs): { name, productHandle,
//   variantTitle, delivery, workerTemplates }.
const OPT = {
  name: "shop",
  productHandle: "t-shirt",
  variantTitle: "L / White",
  delivery: "Phnom Penh Delivery",
  // notification templates the worker's order.placed subscriber must create
  workerTemplates: ["order-placed", "order-placed-staff"],
  ...(globalThis.SMOKE ?? {}),
}

const BASE = process.env.BACKEND_URL
const PK = process.env.PUBLISHABLE_KEY
const TIMEOUT_MS = 15000
const t0 = Date.now()

let step = 0
const ok = (msg) => console.log(`  ok  ${++step}. ${msg}`)
const fail = (msg) => {
  console.error(`  FAIL ${++step}. ${msg}`)
  process.exit(1)
}

async function call(method, path, { body, headers = {}, expect = 200 } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const text = await res.text()
  if (res.status !== expect) {
    fail(`${method} ${path}: HTTP ${res.status} (expected ${expect}): ${text.slice(0, 300)}`)
  }
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return { text }
  }
}

// Wait for a condition, with a deadline (no endless loops).
async function until(what, fn, { timeoutMs = Number(process.env.SMOKE_WAIT_MS ?? 60000), everyMs = 1000 } = {}) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) fail(`timed out after ${timeoutMs / 1000} s waiting for: ${what}`)
    await new Promise((r) => setTimeout(r, everyMs))
  }
}

const store = { "x-publishable-api-key": PK }

// --- server ---------------------------------------------------------------
await call("GET", "/health")
ok("server /health 200")
const adminPage = await fetch(BASE + "/app/", { signal: AbortSignal.timeout(TIMEOUT_MS) })
if (adminPage.status !== 200) fail(`/app/ returned ${adminPage.status}`)
ok("admin dashboard /app/ 200")

// --- store: browse ----------------------------------------------------------
const { regions } = await call("GET", "/store/regions", { headers: store })
const region = regions.find((r) => r.name === "Cambodia")
if (!region) fail("no Cambodia region (seed)")
if (region.currency_code !== "usd") fail(`Cambodia region currency ${region.currency_code}, expected usd`)
ok("Cambodia region in USD")

const { locales } = await call("GET", "/store/locales", { headers: store })
const codes = (locales ?? []).map((l) => l.code)
if (!codes.includes("km-KH")) fail(`store locales ${codes.join(",")} lack km-KH`)
ok("store languages include Khmer (km-KH)")

const { products } = await call(
  "GET",
  `/store/products?handle=${OPT.productHandle}&region_id=${region.id}&fields=*variants.calculated_price`,
  { headers: store }
)
const variant = products[0]?.variants?.find((v) => v.title === OPT.variantTitle)
if (!variant) fail(`demo product ${OPT.productHandle} ${OPT.variantTitle} not listed`)
if (variant.calculated_price?.currency_code !== "usd") fail("product has no USD price for Cambodia")
ok(`product listed with a USD price (${variant.calculated_price.calculated_amount})`)

// --- store: checkout -----------------------------------------------------------
const { cart } = await call("POST", "/store/carts", { headers: store, body: { region_id: region.id } })
await call("POST", `/store/carts/${cart.id}/line-items`, {
  headers: store,
  body: { variant_id: variant.id, quantity: 1 },
})
const address = {
  first_name: "Smoke",
  last_name: "Test",
  address_1: "#111, St 310",
  province: "Phnom Penh",
  city: "Khan Chamkar Mon",
  postal_code: "120100",
  country_code: "kh",
  phone: "012 345 678",
}
await call("POST", `/store/carts/${cart.id}`, {
  headers: store,
  body: { shipping_address: address, billing_address: address, email: "smoke@example.com" },
})
ok("cart with a Cambodian address (province, khan, postal code)")

const { shipping_options } = await call("GET", `/store/shipping-options?cart_id=${cart.id}`, { headers: store })
const delivery = shipping_options.find((o) => o.name === OPT.delivery)
if (!delivery) fail(`no ${OPT.delivery} (got ${shipping_options.map((o) => o.name).join(", ")})`)
await call("POST", `/store/carts/${cart.id}/shipping-methods`, {
  headers: store,
  body: { option_id: delivery.id },
})
ok(`${OPT.delivery} chosen`)

const { payment_collection } = await call("POST", "/store/payment-collections", {
  headers: store,
  body: { cart_id: cart.id },
})
await call("POST", `/store/payment-collections/${payment_collection.id}/payment-sessions`, {
  headers: store,
  body: { provider_id: "pp_system_default" },
})
const completed = await call("POST", `/store/carts/${cart.id}/complete`, { headers: store })
if (completed.type !== "order") fail(`cart complete returned ${completed.type}: ${JSON.stringify(completed.error ?? {})}`)
const orderId = completed.order.id
ok(`order placed (${completed.order.display_id ?? orderId})`)

// --- admin ---------------------------------------------------------------------
const { token } = await call("POST", "/auth/user/emailpass", {
  body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
})
if (!token) fail("admin sign-in returned no token")
const admin = { authorization: `Bearer ${token}` }
ok("admin sign-in")

const { order } = await call(
  "GET",
  `/admin/orders/${orderId}?fields=id,*items,*shipping_address,*shipping_methods`,
  { headers: admin }
)
if (order.shipping_address?.postal_code !== "120100") fail("order lost the postal code")
if (order.shipping_methods?.[0]?.name !== OPT.delivery) fail("order lost its delivery method")
ok("order visible in the admin with its address and delivery")

// --- worker ----------------------------------------------------------------------
// order.placed goes through Redis to the separate worker, whose subscriber
// (packages/medusa-core/src/subscribers/order-placed.ts) creates the order
// notifications. The server alone never handles it.
const notified = await until("the worker's order notifications", async () => {
  // The list route has no resource_id filter (400 "Unrecognized fields"),
  // so match the order here.
  const { notifications } = await call(
    "GET",
    "/admin/notifications?limit=50&order=-created_at&fields=id,channel,template,resource_id",
    { headers: admin }
  )
  const mine = (notifications ?? []).filter((n) => n.resource_id === orderId)
  const have = new Set(mine.map((n) => n.template))
  return OPT.workerTemplates.every((t) => have.has(t)) ? mine : null
})
ok(`worker handled order.placed (${notified.map((n) => `${n.channel}:${n.template}`).join(", ")})`)

console.log(`smoke: PASS (${OPT.name}, ${step} checks, ${Math.round((Date.now() - t0) / 1000)} s)`)
