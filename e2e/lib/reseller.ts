import { expect, type APIRequestContext, type Page } from "@playwright/test"
import { API, PASSWORD, adminGet, adminPost, adminToken, uniqueEmail } from "./portal"
import { testIp } from "./shop-account"
import { fillCambodianAddress } from "./shop"

// Helpers for the reseller category's own scenario specs (flows.spec.ts runs on the CI
// stack and on the local staging; staging-local.spec.ts only on the local staging,
// docs/STAGING_LOCAL.md). Everything goes through the real routes.
export { API, PASSWORD, adminGet, adminPost, adminToken, uniqueEmail, testIp }

export const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** The local staging's seller shop hosts (SELLER_HOSTS), or none (the CI stack runs in path mode). */
export const SELLER_HOSTS = (process.env.SELLER_HOSTS ?? "").split(",").filter(Boolean)
export const hasSellerHosts = SELLER_HOSTS.length >= 3
export const shopUrl = (host: string, path = "/kh") => `https://${host}${path}`

export type Seller = Awaited<ReturnType<typeof newSeller>>

/**
 * A seller made through the real routes: the admin invites them (active), they register and accept the
 * invite, sign in. `pick` product handles are put in their shop. `domain` is their own shop host.
 */
export async function newSeller(
  request: APIRequestContext,
  options: { label?: string; domain?: string; pick?: string[]; status?: "active" | "pending" } = {},
) {
  const handle = `e2e-${unique()}`
  const email = uniqueEmail("seller")
  const name = `E2E ${options.label ?? "Shop"} ${handle}`
  const invited = await adminPost(request, "/admin/sellers", { handle, name, email, status: options.status ?? "active" })
  const sellerId = invited.seller.id as string
  const reg = await request.post(`${API}/auth/seller/emailpass/register`, { data: { email, password: PASSWORD }, headers: testIp() })
  expect(reg.ok(), `seller register: ${reg.status()} ${await reg.text()}`).toBeTruthy()
  const accept = await request.post(`${API}/sellers/accept`, {
    data: { invite_code: invited.invite_code },
    headers: { authorization: `Bearer ${(await reg.json()).token}`, ...testIp() },
  })
  expect(accept.ok(), `accept: ${accept.status()} ${await accept.text()}`).toBeTruthy()
  const login = await request.post(`${API}/auth/seller/emailpass`, { data: { email, password: PASSWORD }, headers: testIp() })
  expect(login.ok(), `seller sign-in: ${login.status()}`).toBeTruthy()
  const token = (await login.json()).token as string
  const seller = { id: sellerId, handle, email, name, token, key: invited.publishable_key as string, inviteCode: invited.invite_code as string, domain: null as string | null }
  if (options.domain) await claimDomain(request, seller, options.domain)
  if (options.pick?.length) await pickProducts(request, seller, options.pick)
  return seller
}

/** Gives `host` to the seller; takes it from any other seller that has it (a host is unique). */
export async function claimDomain(request: APIRequestContext, seller: { id: string; domain: string | null }, host: string) {
  const { sellers } = await adminGet(request, "/admin/sellers?limit=100")
  for (const s of sellers as { id: string; domain: string | null }[]) {
    if (s.domain === host && s.id !== seller.id) await adminPost(request, `/admin/sellers/${s.id}`, { domain: null })
  }
  await adminPost(request, `/admin/sellers/${seller.id}`, { domain: host })
  seller.domain = host
}

export function asSeller(request: APIRequestContext, seller: { token: string }) {
  const headers = { authorization: `Bearer ${seller.token}`, ...testIp() }
  return {
    get: (path: string) => request.get(`${API}${path}`, { headers }),
    post: (path: string, data: object) => request.post(`${API}${path}`, { headers, data }),
  }
}

/** Puts the products with these handles in the seller's shop (through the seller's own route). */
export async function pickProducts(request: APIRequestContext, seller: { token: string }, handles: string[]) {
  const me = asSeller(request, seller)
  const { products } = await (await me.get("/sellers/me/products")).json()
  const ids = (products as { id: string; handle: string }[]).filter((p) => handles.includes(p.handle)).map((p) => p.id)
  expect(ids.length, `products ${handles} offered to the seller`).toBe(handles.length)
  const res = await me.post("/sellers/me/products", { add: ids })
  expect(res.ok(), `pick: ${res.status()} ${await res.text()}`).toBeTruthy()
}

export const sellerHeaders = (seller: { key: string }, token?: string) => ({
  "x-publishable-api-key": seller.key,
  ...(token ? { authorization: `Bearer ${token}` } : {}),
})

const ADDRESS = {
  first_name: "E2E", last_name: "Buyer", address_1: "#111, St 310", province: "Phnom Penh",
  city: "Khan Chamkar Mon", postal_code: "120100", country_code: "kh", phone: "012 345 678",
}

/** A buyer's pay-later order in the seller's shop through the Store API (the seller's key). */
export async function placeSellerOrder(request: APIRequestContext, seller: { key: string }, handle = "t-shirt", quantity = 1) {
  const h = sellerHeaders(seller)
  const post = async (path: string, data: object) => {
    const res = await request.post(API + path, { headers: h, data })
    expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
    return res.json()
  }
  const regions = await (await request.get(`${API}/store/regions`, { headers: h })).json()
  const region = regions.regions.find((r: { countries?: { iso_2: string }[] }) => r.countries?.some((c) => c.iso_2 === "kh"))
  const { products } = await (
    await request.get(`${API}/store/products?handle=${handle}&region_id=${region.id}&fields=*variants`, { headers: h })
  ).json()
  expect(products?.length, `${handle} in the seller's shop`).toBe(1)
  const { cart } = await post("/store/carts", { region_id: region.id })
  await post(`/store/carts/${cart.id}/line-items`, { variant_id: products[0].variants[0].id, quantity })
  await post(`/store/carts/${cart.id}`, { shipping_address: ADDRESS, billing_address: ADDRESS, email: `buyer-${unique()}@example.com` })
  const { shipping_options } = await (await request.get(`${API}/store/shipping-options?cart_id=${cart.id}`, { headers: h })).json()
  await post(`/store/carts/${cart.id}/shipping-methods`, { option_id: shipping_options[0].id })
  const { payment_collection } = await post("/store/payment-collections", { cart_id: cart.id })
  await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, { provider_id: "pp_system_default" })
  const done = await post(`/store/carts/${cart.id}/complete`, {})
  expect(done.type).toBe("order")
  return done.order as { id: string; display_id: number; total: number }
}

/** Polls `fn` until it returns something truthy. */
export async function eventually<T>(what: string, fn: () => Promise<T | undefined | false | null>, seconds = 60): Promise<T> {
  for (let i = 0; i < seconds * 2; i++) {
    const v = await fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`timed out waiting for ${what}`)
}

/** Adds the demo T-shirt on the page's current host and waits for the cart count. */
export async function addTShirtAt(page: Page, base: string) {
  await page.goto(`${base}/kh/products/t-shirt`)
  const product = page.getByTestId("product-container")
  await expect(product.getByTestId("product-title")).toHaveText("Medusa T-Shirt")
  await product.getByTestId("option-button").filter({ hasText: /^L$/ }).first().click()
  await product.getByTestId("option-button").filter({ hasText: /^White$/ }).first().click()
  await product.getByTestId("add-product-button").click()
  await expect(page.getByTestId("add-to-cart-error")).toHaveCount(0)
  await expect(page.getByText(/Cart \(1\)/).first()).toBeAttached()
}

/** Cart to the PayWay stand-in page (ABA PayWay chosen). Returns the buyer's email. */
export async function toPayWayAt(page: Page, base: string, email = `payway-${unique()}@example.com`) {
  await addTShirtAt(page, base)
  await page.goto(`${base}/kh/cart`)
  await page.getByTestId("checkout-button").click()
  await fillCambodianAddress(page, email)
  await page.getByTestId("submit-address-button").click()
  await page.getByTestId("delivery-option-radio").filter({ hasText: "Phnom Penh Delivery" }).click()
  await page.getByTestId("submit-delivery-option-button").click()
  await page.getByText(/ABA PayWay/).first().click()
  await page.getByTestId("submit-payment-button").click()
  await page.getByTestId("submit-order-button").click()
  await expect(page).toHaveURL(/payway\.reseller\.localhost/, { timeout: 30_000 })
  return email
}
