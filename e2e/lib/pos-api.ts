import { expect, type APIRequestContext } from "@playwright/test"
import { API, PASSWORD, adminGet, adminPost, uniqueEmail } from "./portal"
import { OPENING_CASH, createRegisterRecord, shopLocation, storeInfo } from "./pos"

// API-level helpers of the POS scenario specs (TASKS F-255): cashiers, shifts and
// sales through the backend, and products, prices and promotions of a test's own,
// so a test never depends on or disturbs another test's stock or price.

/** A cashier token from the backend's sign-in route. */
export async function cashierToken(request: APIRequestContext, email: string, password = PASSWORD) {
  const res = await request.post(`${API}/auth/cashier/emailpass`, { data: { email, password } })
  expect(res.ok(), `cashier sign-in: ${res.status()} ${await res.text()}`).toBeTruthy()
  return (await res.json()).token as string
}

/** An invited cashier through the API: the admin's invitation, the password, the accept step. */
export async function apiCashier(request: APIRequestContext, email = uniqueEmail("api-cashier")) {
  const { cashier, invite_code } = await adminPost(request, "/admin/pos/cashiers", { name: "E2E Api Cashier", email })
  const reg = await registerCashier(request, email)
  const accept = await request.post(`${API}/pos/cashiers/accept`, {
    data: { invite_code },
    headers: { authorization: `Bearer ${(await reg.json()).token}` },
  })
  expect(accept.ok(), `accept: ${accept.status()} ${await accept.text()}`).toBeTruthy()
  return { id: cashier.id as string, email: email.toLowerCase(), token: await cashierToken(request, email) }
}

/**
 * The register call, patient with the per-address sign-up limit (10 a minute, AUTH_LIMITS.signup): a
 * run makes many cashiers from one address, so a 429 waits for the time it names and tries again.
 */
export async function registerCashier(request: APIRequestContext, email: string, password = PASSWORD) {
  for (let attempt = 0; ; attempt++) {
    const res = await request.post(`${API}/auth/cashier/emailpass/register`, { data: { email, password } })
    if (res.status() !== 429 || attempt >= 2) {
      expect(res.ok(), `register: ${res.status()} ${await res.text()}`).toBeTruthy()
      return res
    }
    const seconds = Number(/wait (\d+) seconds/.exec(await res.text())?.[1] ?? 30)
    await new Promise((r) => setTimeout(r, Math.min(seconds + 1, 62) * 1000))
  }
}

/** A cashier's call to /pos/*; returns status and body (never throws on a refusal). */
export async function tillCall(
  request: APIRequestContext,
  token: string,
  method: "GET" | "POST",
  path: string,
  data?: object
) {
  const res = await request.fetch(`${API}/pos${path}`, {
    method,
    data,
    headers: { authorization: `Bearer ${token}` },
  })
  const text = await res.text()
  let body: any = null
  try {
    body = JSON.parse(text)
  } catch {
    body = text
  }
  return { status: res.status(), body }
}

/** An open shift for the cashier on a fresh register, through the API. */
export async function apiShift(request: APIRequestContext, token: string, opening = OPENING_CASH) {
  const register = await createRegisterRecord(request)
  const res = await tillCall(request, token, "POST", "/shifts/open", { register_id: register.id, opening_cash: opening })
  expect(res.status, JSON.stringify(res.body)).toBe(201)
  return { register, shiftId: res.body.shift.id as string }
}

export type TestProduct = {
  productId: string
  variantId: string
  sku: string
  title: string
  inventoryItemId: string
  locationId: string
}

/**
 * A published product of its own: one variant, a price in the store's default currency, stock at
 * the shop's location, in the default sales channel unless `channelId` says otherwise.
 */
export async function createProduct(
  request: APIRequestContext,
  opts: { price?: number; stock?: number; locationId?: string; channelId?: string } = {}
): Promise<TestProduct> {
  const { price = 10, stock = 100 } = opts
  const location = opts.locationId ? { id: opts.locationId } : await shopLocation(request)
  const { currency, channelId } = await storeInfo(request)
  const { shipping_profiles } = await adminGet(request, "/admin/shipping-profiles?limit=1")
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase()
  const sku = `E2E-${suffix}`
  const { product } = await adminPost(request, "/admin/products", {
    title: `E2E Item ${suffix}`,
    status: "published",
    shipping_profile_id: shipping_profiles[0].id,
    sales_channels: [{ id: opts.channelId ?? channelId }],
    options: [{ title: "Size", values: ["One"] }],
    variants: [
      {
        title: "One",
        sku,
        options: { Size: "One" },
        manage_inventory: true,
        prices: [{ currency_code: currency, amount: price }],
      },
    ],
  })
  const { inventory_items } = await adminGet(request, `/admin/inventory-items?sku=${sku}&fields=id`)
  await adminPost(request, `/admin/inventory-items/${inventory_items[0].id}/location-levels`, {
    location_id: location.id,
    stocked_quantity: stock,
  })
  return {
    productId: product.id as string,
    variantId: product.variants[0].id as string,
    sku,
    title: product.title as string,
    inventoryItemId: inventory_items[0].id as string,
    locationId: location.id as string,
  }
}

/** Sets the price (default currency) of a product made by createProduct. */
export async function setPrice(request: APIRequestContext, p: { productId: string; variantId: string }, amount: number) {
  const { currency } = await storeInfo(request)
  await adminPost(request, `/admin/products/${p.productId}/variants/${p.variantId}`, {
    prices: [{ currency_code: currency, amount }],
  })
}

/** The stocked and reserved quantity of an inventory item at a location. */
export async function stockAt(request: APIRequestContext, inventoryItemId: string, locationId: string) {
  const { inventory_items } = await adminGet(
    request,
    `/admin/inventory-items?id=${inventoryItemId}&fields=id,location_levels.location_id,location_levels.stocked_quantity,location_levels.reserved_quantity`
  )
  const level = inventory_items[0].location_levels.find((l: { location_id: string }) => l.location_id === locationId)
  return { stocked: Number(level?.stocked_quantity ?? 0), reserved: Number(level?.reserved_quantity ?? 0) }
}

/** A percentage promotion code of its own, active, on the whole order. */
export async function createPromotion(request: APIRequestContext, percent = 10) {
  const { currency } = await storeInfo(request)
  const code = `E2E${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  await adminPost(request, "/admin/promotions", {
    code,
    type: "standard",
    status: "active",
    application_method: { type: "percentage", target_type: "order", allocation: "across", value: percent, currency_code: currency },
  })
  return code
}

/** An order as the admin sees it, with its payments. */
export async function adminOrder(request: APIRequestContext, id: string) {
  const { order } = await adminGet(
    request,
    `/admin/orders/${id}?fields=id,display_id,email,customer_id,status,payment_status,fulfillment_status,total,discount_total,metadata,*items,*payment_collections.payments`
  )
  return order
}
