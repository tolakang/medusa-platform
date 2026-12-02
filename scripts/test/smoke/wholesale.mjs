// Stack smoke for wholesale (TASKS T-04, docs/TEST_STRATEGY.md L4).
// Plain Node 22 (fetch), no packages. Run by scripts/test/stack-smoke.sh.
//
// The B2B starter needs a signed-in buyer who is an employee of a company.
// The steps follow wholesale/backend/integration-tests/utils/b2b.ts
// (register → company → employee → cart → checkout), which the HTTP tests
// use in CI, but against the production image with Redis and a separate
// worker. The worker's order.placed subscriber
// (wholesale/backend/src/subscribers/invoice-order-placed.ts) gives the order
// its invoice, read back through GET /admin/orders/:id/invoice
// (integration-tests/http/b2b-invoices.spec.ts).
// Admin sign-in: POST /auth/user/emailpass returns { token }
// (docs.medusajs.com/resources/commerce-modules/auth/authentication-route#login-route).
//
// Env: BACKEND_URL, PUBLISHABLE_KEY (the Wholesale channel's), ADMIN_EMAIL,
// ADMIN_PASSWORD.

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

async function call(method, path, { body, headers = {}, expect = 200, raw = false } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (raw) return res
  const text = await res.text()
  if (res.status !== expect) {
    fail(`${method} ${path}: HTTP ${res.status} (expected ${expect}): ${text.slice(0, 300)}`)
  }
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return { text } // e.g. /health answers "OK"
  }
}

async function until(what, fn, { timeoutMs = Number(process.env.SMOKE_WAIT_MS ?? 60000), everyMs = 1000 } = {}) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) fail(`timed out after ${timeoutMs / 1000} s waiting for: ${what}`)
    await new Promise((r) => setTimeout(r, everyMs))
  }
}

const store = (token) => ({
  "x-publishable-api-key": PK,
  ...(token ? { authorization: `Bearer ${token}` } : {}),
})

// --- server ---------------------------------------------------------------
await call("GET", "/health")
ok("server /health 200")
const adminPage = await fetch(BASE + "/app/", { signal: AbortSignal.timeout(TIMEOUT_MS) })
if (adminPage.status !== 200) fail(`/app/ returned ${adminPage.status}`)
ok("admin dashboard /app/ 200")

const { token: adminToken } = await call("POST", "/auth/user/emailpass", {
  body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
})
if (!adminToken) fail("admin sign-in returned no token")
const admin = { authorization: `Bearer ${adminToken}` }
ok("admin sign-in")

// --- catalog ----------------------------------------------------------------
const { regions } = await call("GET", "/store/regions", { headers: store() })
const region = regions.find((r) => r.currency_code === "eur") ?? regions[0]
if (!region) fail("no region (seed-initial-data)")
// The catalog needs a signed-in customer (WHOLESALE_REQUIRE_LOGIN, on by
// default; F-068, integration-tests/http/catalog-login.spec.ts).
await call("GET", "/store/products?limit=1", { headers: store(), expect: 401 })
ok("catalog refused to a guest (sign-in required)")

// --- buyer: register, company, employee -----------------------------------
const email = `smoke-${Date.now()}@b2b.test`
const password = "smoke-password"
const { token: registerToken } = await call("POST", "/auth/customer/emailpass/register", {
  body: { email, password },
})
const { customer } = await call("POST", "/store/customers", {
  headers: { ...store(), authorization: `Bearer ${registerToken}` },
  body: { email },
})
ok("buyer registered")

const {
  companies: [company],
} = await call("POST", "/admin/companies", {
  headers: admin,
  body: { name: "Smoke Wholesale", email: "smoke-company@b2b.test", currency_code: "eur" },
})
await call("POST", `/admin/companies/${company.id}/employees`, {
  headers: admin,
  body: { customer_id: customer.id },
})
// A new session after the employee record exists (b2b.ts does the same).
const { token: buyerToken } = await call("POST", "/auth/customer/emailpass", {
  body: { email, password },
})
ok("company created and the buyer added as its employee")

const { products } = await call(
  "GET",
  "/store/products?fields=id,title,variants.id&limit=1&order=handle",
  { headers: store(buyerToken) }
)
const variantId = products[0]?.variants?.[0]?.id
if (!variantId) fail("no product in the Wholesale channel (seed-b2b)")
ok(`signed-in buyer sees the Wholesale catalog (${products[0].title})`)

// --- checkout ---------------------------------------------------------------
const { cart } = await call("POST", "/store/carts", {
  headers: store(buyerToken),
  body: {
    region_id: region.id,
    email,
    shipping_address: {
      first_name: "Smoke",
      last_name: "Buyer",
      address_1: "1 Trade St",
      city: "Berlin",
      country_code: "de",
      postal_code: "10115",
    },
    items: [{ variant_id: variantId, quantity: 1 }],
  },
})
const { shipping_options } = await call("GET", `/store/shipping-options?cart_id=${cart.id}`, {
  headers: store(buyerToken),
})
if (!shipping_options?.length) fail("no shipping option for the cart")
await call("POST", `/store/carts/${cart.id}/shipping-methods`, {
  headers: store(buyerToken),
  body: { option_id: shipping_options[0].id },
})
const { payment_collection } = await call("POST", "/store/payment-collections", {
  headers: store(buyerToken),
  body: { cart_id: cart.id },
})
await call("POST", `/store/payment-collections/${payment_collection.id}/payment-sessions`, {
  headers: store(buyerToken),
  body: { provider_id: "pp_system_default" },
})
const completed = await call("POST", `/store/carts/${cart.id}/complete`, { headers: store(buyerToken) })
if (completed.type !== "order") fail(`cart complete returned ${completed.type}: ${JSON.stringify(completed.error ?? {})}`)
const orderId = completed.order.id
ok(`order placed by the company buyer (${completed.order.display_id ?? orderId})`)

const { order } = await call("GET", `/admin/orders/${orderId}?fields=id,email`, { headers: admin })
if (order.email !== email) fail("order not visible in the admin")
ok("order visible in the admin")

// --- worker -------------------------------------------------------------------
await until("the worker's invoice for the order", async () => {
  const res = await call("GET", `/admin/orders/${orderId}/invoice`, { headers: admin, raw: true })
  return res.status === 200
})
ok("worker handled order.placed (invoice PDF ready)")

console.log(`smoke: PASS (wholesale, ${step} checks, ${Math.round((Date.now() - t0) / 1000)} s)`)
