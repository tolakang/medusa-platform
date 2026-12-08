import { expect, type APIRequestContext, type Page } from "@playwright/test"

// Shared by the wholesale storefront tests (TASKS T-06b, F-242). The shop needs
// a signed-in buyer who is a company employee, so tests make one through the
// API first, as scripts/test/smoke/wholesale.mjs does: register, create the
// customer, then the admin creates the company and adds the employee.
export const API = process.env.ADMIN_URL ?? "http://backend:9000"
// The country, currency, city and a product SKU of the target shop: the test stack seeds Europe (de, EUR, WEBCAM-BLACK), the local staging seeds Cambodia (scripts/staging-local.sh).
export const CC = process.env.E2E_COUNTRY ?? "de"
export const CUR = process.env.E2E_CURRENCY ?? "eur"
export const CITY = CC === "kh" ? "Phnom Penh" : "Berlin"
export const SKU = process.env.E2E_SKU ?? (CC === "kh" ? "DRK-COCO-24" : "WEBCAM-BLACK")
export const PK = process.env.PK ?? "pk_e2e_wholesale"

export type Buyer = {
  email: string
  password: string
  customerId: string
  companyId: string | null
  adminHeaders: Record<string, string>
}

// The backend limits sign-up per IP (10 a minute); the test stack reads the
// caller's IP from x-test-ip (docker-compose.test.yml CLIENT_IP_HEADER), so
// each API call comes from its own made-up address.
let nextIp = Math.floor(Math.random() * 60000)
const testIp = () => ({
  "x-test-ip": `198.18.${Math.floor(++nextIp / 250) % 250}.${(nextIp % 250) + 1}`,
})

async function post(
  request: APIRequestContext,
  path: string,
  data: object,
  headers: Record<string, string> = {},
) {
  const res = await request.post(API + path, { data, headers: { ...testIp(), ...headers } })
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
  return res.json()
}

export async function adminHeaders(request: APIRequestContext) {
  const { token } = await post(request, "/auth/user/emailpass", {
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  })
  return { authorization: `Bearer ${token}` }
}

/**
 * A registered customer. `company: false` stops before the company (a sign-up
 * whose company step failed); `companyId` joins that company as an employee;
 * otherwise a new company is made and this customer is its (admin) employee.
 */
export async function makeBuyer(
  request: APIRequestContext,
  options: {
    company?: boolean
    companyId?: string
    isAdmin?: boolean
    emailPrefix?: string
    companyName?: string
    paymentTerms?: "prepaid" | "net_15" | "net_30" | "net_60"
    status?: "pending" | "approved" | "suspended"
    /** Same as status "approved" (the name #252 used). */
    adminApproved?: boolean
  } = {},
): Promise<Buyer> {
  const email = `${options.emailPrefix ?? "e2e"}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@b2b.test`
  const password = "e2e-password"
  const { token: reg } = await post(request, "/auth/customer/emailpass/register", { email, password })
  const { customer } = await post(
    request,
    "/store/customers",
    { email, first_name: "E2E", last_name: "Buyer" },
    { authorization: `Bearer ${reg}`, "x-publishable-api-key": PK },
  )
  const admin = await adminHeaders(request)
  let companyId: string | null = options.companyId ?? null
  if (options.company !== false) {
    if (!companyId) {
      const {
        companies: [company],
      } = await post(
        request,
        "/admin/companies",
        {
          name: options.companyName ?? "E2E Trading",
          email,
          currency_code: CUR,
          // A company is prepaid by default, and then pays only with PayWay when
          // PayWay is set up (payment-terms-provider.ts); the journeys pay by invoice.
          payment_terms: options.paymentTerms ?? "net_30",
          ...(options.status || options.adminApproved
            ? { status: options.status ?? "approved" }
            : {}),
        },
        admin,
      )
      companyId = company.id
    }
    await post(
      request,
      `/admin/companies/${companyId}/employees`,
      { customer_id: customer.id, ...(options.isAdmin ? { is_admin: true } : {}) },
      admin,
    )
  }
  return { email, password, customerId: customer.id, companyId, adminHeaders: admin }
}

/**
 * Signs the browser in. The shop limits sign-ins per IP (10 a minute) and all
 * browser sign-ins reach the backend from the storefront's one address, so a
 * test takes the session token through the API (own x-test-ip) and sets the
 * storefront's cookie. The sign-in form itself is clicked through in
 * b2b.spec.ts.
 */
export async function signIn(page: Page, buyer: Pick<Buyer, "email" | "password">) {
  const token = await buyerToken(page.request, buyer)
  await page.context().addCookies([
    { name: "_medusa_jwt", value: token, url: process.env.STOREFRONT_URL ?? "http://localhost:8000" },
  ])
  await page.goto(`/${CC}/account`)
  await expect(page.getByTestId("login-page")).toHaveCount(0)
}

// ---- the buyer's own API session (as the smoke test does it) ----------------

const store = (token: string) => ({ authorization: `Bearer ${token}`, "x-publishable-api-key": PK })

/** A new session, after the employee record exists. */
export async function buyerToken(request: APIRequestContext, buyer: Pick<Buyer, "email" | "password">) {
  const { token } = await post(request, "/auth/customer/emailpass", {
    email: buyer.email,
    password: buyer.password,
  })
  return token as string
}

async function get(request: APIRequestContext, path: string, headers: Record<string, string>) {
  const res = await request.get(API + path, { headers: { ...testIp(), ...headers } })
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
  return res.json()
}

/**
 * A cart of one product with address, shipping method and the invoice
 * payment session, ready for POST /store/carts/:id/complete.
 */
export async function readyCart(request: APIRequestContext, buyer: Buyer, token: string, quantity = 1) {
  const { regions } = await get(request, "/store/regions", { "x-publishable-api-key": PK })
  const { products } = await get(
    request,
    "/store/products?fields=id,title,variants.id&limit=1&order=handle",
    store(token),
  )
  const variantId = products[0]?.variants?.[0]?.id as string
  expect(variantId, "a product in the Wholesale channel").toBeTruthy()
  const { cart } = await post(
    request,
    "/store/carts",
    {
      region_id: regions[0].id,
      email: buyer.email,
      shipping_address: {
        first_name: "E2E",
        last_name: "Buyer",
        address_1: "1 Trade St",
        city: CITY,
        country_code: CC,
        postal_code: "10115",
      },
      items: [{ variant_id: variantId, quantity }],
    },
    store(token),
  )
  const { shipping_options } = await get(request, `/store/shipping-options?cart_id=${cart.id}`, store(token))
  await post(request, `/store/carts/${cart.id}/shipping-methods`, { option_id: shipping_options[0].id }, store(token))
  const { payment_collection } = await post(request, "/store/payment-collections", { cart_id: cart.id }, store(token))
  await post(
    request,
    `/store/payment-collections/${payment_collection.id}/payment-sessions`,
    { provider_id: "pp_system_default" },
    store(token),
  )
  return cart.id as string
}

/** Complete a cart; the raw answer, so a test can expect a refusal. */
export async function completeCart(request: APIRequestContext, token: string, cartId: string) {
  const res = await request.post(`${API}/store/carts/${cartId}/complete`, { headers: { ...testIp(), ...store(token) } })
  return { status: res.status(), body: await res.json() }
}

/** An order placed through the API; returns its id and number. */
export async function placeOrder(request: APIRequestContext, buyer: Buyer, quantity = 1) {
  const token = await buyerToken(request, buyer)
  const cartId = await readyCart(request, buyer, token, quantity)
  const done = await completeCart(request, token, cartId)
  expect(done.body.type, JSON.stringify(done.body)).toBe("order")
  return { orderId: done.body.order.id as string, displayId: done.body.order.display_id as number, token }
}

export { store }
export const storeGet = get
export const storePost = post
