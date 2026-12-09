import { expect, type APIRequestContext, type Page } from "@playwright/test"
import { API, PASSWORD, adminGet, adminPost, storeHeaders } from "./ecommerce"
import { fillCambodianAddress } from "./shop"
import { createVendorWithProduct, unique } from "./vendor"

// Helpers for the marketplace category's own scenario specs (flows.spec.ts runs
// on the CI stack and on the local staging; staging-local.spec.ts only on the
// local staging, docs/STAGING_LOCAL.md). Everything goes through the real
// routes (the same ones the shop and the portal call).
export { API, PASSWORD, adminGet, adminPost, storeHeaders, unique }

export type Vendor = Awaited<ReturnType<typeof createVendorWithProduct>>

/** A vendor made through the API: signed up, email confirmed, approved, one product published. */
export async function newVendor(request: APIRequestContext, label: string, stock = 5) {
  const id = unique()
  return createVendorWithProduct(request, { name: `E2E ${label} ${id}`, product: `E2E ${label} Item ${id}`, stock })
}

/** A call to a vendor route with the vendor's own token. */
export function asVendor(request: APIRequestContext, vendor: { token: string }) {
  const headers = { authorization: `Bearer ${vendor.token}` }
  return {
    get: (path: string) => request.get(`${API}${path}`, { headers }),
    post: (path: string, data: object) => request.post(`${API}${path}`, { headers, data }),
    delete: (path: string) => request.delete(`${API}${path}`, { headers }),
  }
}

/** The first variant of a published product, from the Store API. */
export async function variantOf(request: APIRequestContext, handle: string) {
  const regions = await (await request.get(`${API}/store/regions`, { headers: storeHeaders() })).json()
  const region = regions.regions.find((r: { countries?: { iso_2: string }[] }) => r.countries?.some((c) => c.iso_2 === "kh"))
  const { products } = await (
    await request.get(`${API}/store/products?handle=${encodeURIComponent(handle)}&region_id=${region.id}&fields=*variants`, {
      headers: storeHeaders(),
    })
  ).json()
  expect(products?.length, `product ${handle} in the shop`).toBe(1)
  return { region, variantId: products[0].variants[0].id as string }
}

const ADDRESS = {
  first_name: "E2E", last_name: "Buyer", address_1: "#111, St 310", province: "Phnom Penh",
  city: "Khan Chamkar Mon", postal_code: "120100", country_code: "kh", phone: "012 345 678",
}

/**
 * A buyer's order through the Store API: one line per entry in `lines` (a vendor product handle and a
 * quantity), pay later, completed the way the shop does (`complete-vendor`). Returns the parent order id,
 * the child orders and the cart id.
 */
export async function placeOrder(
  request: APIRequestContext,
  lines: { handle: string; quantity?: number }[],
  options: { token?: string; email?: string } = {},
) {
  const h = storeHeaders(options.token)
  const post = async (path: string, data: object) => {
    const res = await request.post(API + path, { headers: h, data })
    expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
    return res.json()
  }
  let region: { id: string } | undefined
  const variants: { variantId: string; quantity: number }[] = []
  for (const l of lines) {
    const v = await variantOf(request, l.handle)
    region = v.region
    variants.push({ variantId: v.variantId, quantity: l.quantity ?? 1 })
  }
  const { cart } = await post("/store/carts", { region_id: region!.id, ...(options.email ? { email: options.email } : {}) })
  for (const v of variants) await post(`/store/carts/${cart.id}/line-items`, { variant_id: v.variantId, quantity: v.quantity })
  await post(`/store/carts/${cart.id}`, { shipping_address: ADDRESS, billing_address: ADDRESS, email: options.email ?? `buyer-${unique()}@example.com` })
  const { shipping_options } = await (await request.get(`${API}/store/shipping-options?cart_id=${cart.id}`, { headers: h })).json()
  await post(`/store/carts/${cart.id}/shipping-methods`, { option_id: shipping_options[0].id })
  const { payment_collection } = await post("/store/payment-collections", { cart_id: cart.id })
  await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, { provider_id: "pp_system_default" })
  const done = await post(`/store/carts/${cart.id}/complete-vendor`, {})
  expect(done.type).toBe("order")
  return { cartId: cart.id as string, orderId: done.order.id as string, vendorOrders: done.vendor_orders as unknown }
}

/** Adds one vendor product to the cart on its product page; waits for the cart count. */
export async function addVendorProduct(page: Page, handle: string, count: number) {
  await page.goto(`/kh/products/${handle}`)
  const add = page.getByTestId("add-product-button").first()
  await expect(add).toHaveText("Add to cart")
  await add.click()
  await expect(page.getByTestId("add-to-cart-error")).toHaveCount(0)
  await expect(page.getByText(new RegExp(`Cart \\(${count}\\)`)).first()).toBeAttached()
}

/** Cart (one line of each product) to the PayWay stand-in's page. Returns the buyer's email. */
export async function toPayWay(page: Page, handles: string[], email = `payway-${unique()}@example.com`) {
  for (let i = 0; i < handles.length; i++) await addVendorProduct(page, handles[i], i + 1)
  await page.goto("/kh/cart")
  await page.getByTestId("checkout-button").click()
  await fillCambodianAddress(page, email)
  await page.getByTestId("submit-address-button").click()
  await page.getByTestId("delivery-option-radio").filter({ hasText: "Phnom Penh Delivery" }).click()
  await page.getByTestId("submit-delivery-option-button").click()
  await page.getByText(/ABA PayWay/).first().click()
  await page.getByTestId("submit-payment-button").click()
  await page.getByTestId("submit-order-button").click()
  await expect(page).toHaveURL(/payway\.marketplace\.localhost/, { timeout: 30_000 })
  return email
}

/** Polls `fn` until it returns something truthy (the store's list cache lives up to 60 s, F-262). */
export async function eventually<T>(what: string, fn: () => Promise<T | undefined | false | null>, seconds = 90): Promise<T> {
  for (let i = 0; i < seconds * 2; i++) {
    const v = await fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`timed out waiting for ${what}`)
}

/** A vendor's orders (its own child orders), newest first. */
export async function vendorOrders(request: APIRequestContext, vendor: { token: string }, query = "") {
  const res = await asVendor(request, vendor).get(`/vendors/me/orders${query}`)
  expect(res.ok(), `GET /vendors/me/orders${query}: ${res.status()}`).toBeTruthy()
  return (await res.json()) as {
    orders: { id: string; display_id: number; items: { title: string; quantity: number }[]; total: number }[]
    count: number
    open_count: number
  }
}
