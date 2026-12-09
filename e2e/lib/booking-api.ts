import { expect, type APIRequestContext } from "@playwright/test"
import { API, adminGet, adminPost, storeHeaders } from "./ecommerce"

// Store and admin API helpers for the booking scenario specs (flows.spec.ts on
// the CI stack and the local staging, staging-local.spec.ts on the staging
// only). They drive the same routes the storefront does: slots, the booking
// cart route, the cart's payment and completion, the customer's bookings.

export type Slot = { resource_id: string; resource_name?: string; starts_at: string; ends_at: string; remaining?: number }
export { API, adminGet, adminPost, storeHeaders }

const iso = (d: Date) => d.toISOString().slice(0, 10)

/** The Cambodia region and a service's variant (by SKU), from the Store API. */
export async function serviceVariant(request: APIRequestContext, handle: string, sku?: string) {
  const regions = await (await request.get(`${API}/store/regions`, { headers: storeHeaders() })).json()
  const region = regions.regions.find((r: { countries?: { iso_2: string }[] }) => r.countries?.some((c) => c.iso_2 === "kh"))
  const { products } = await (
    await request.get(`${API}/store/products?handle=${handle}&region_id=${region.id}&fields=*variants`, { headers: storeHeaders() })
  ).json()
  expect(products?.length, `service ${handle} in the seed`).toBe(1)
  const variants = products[0].variants as { id: string; sku: string }[]
  const variant = sku ? variants.find((v) => v.sku === sku) : variants[0]
  expect(variant, `variant ${sku} of ${handle}`).toBeTruthy()
  return { regionId: region.id as string, variantId: variant!.id, variants }
}

/** Free slots of a service on a date (YYYY-MM-DD). */
export async function slotsOn(request: APIRequestContext, variantId: string, date: string, extra = "") {
  const res = await request.get(`${API}/store/booking/slots?variant_id=${variantId}&date=${date}${extra}`, { headers: storeHeaders() })
  expect(res.ok(), `slots ${date}: ${res.status()} ${await res.text()}`).toBeTruthy()
  return (await res.json()) as { date: string; duration_minutes: number; slots: Slot[] }
}

/**
 * A free slot a few days ahead, on a day picked at random (2 to 11 days, as the
 * browser helper chooseFreeTime): tests that run side by side don't hold the same
 * time. Skips closed days (Sunday has no times).
 */
export async function freeSlot(request: APIRequestContext, variantId: string, extra = "") {
  const first = 2 + Math.floor(Math.random() * 10)
  for (let i = 0; i < 20; i++) {
    const date = iso(new Date(Date.now() + (first + i) * 86_400_000))
    const { slots } = await slotsOn(request, variantId, date, extra)
    if (slots.length) return { date, slot: slots[Math.floor(Math.random() * slots.length)] }
  }
  throw new Error("no free slot in the next 30 days")
}

/** A cart in the Cambodia region; with a token it belongs to that customer. */
export async function newCart(request: APIRequestContext, regionId: string, token?: string) {
  const res = await request.post(`${API}/store/carts`, { headers: storeHeaders(token), data: { region_id: regionId } })
  expect(res.ok(), `cart: ${res.status()} ${await res.text()}`).toBeTruthy()
  return (await res.json()).cart.id as string
}

/** Holds a slot in a cart (POST /store/booking/cart); returns the raw response. */
export async function holdSlot(
  request: APIRequestContext,
  cartId: string,
  variantId: string,
  slot: Slot,
  token?: string,
  extra: object = {},
) {
  return request.post(`${API}/store/booking/cart`, {
    headers: storeHeaders(token),
    data: { cart_id: cartId, variant_id: variantId, resource_id: slot.resource_id, starts_at: slot.starts_at, ends_at: slot.ends_at, ...extra },
  })
}

/** Email, payment (pay later) and completion of a cart with a booking; returns the order id. */
export async function placeBookingOrder(request: APIRequestContext, cartId: string, email: string, token?: string, provider = "pp_system_default") {
  const h = storeHeaders(token)
  const post = async (path: string, data: object) => {
    const res = await request.post(API + path, { headers: h, data })
    expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
    return res.json()
  }
  await post(`/store/carts/${cartId}`, { email })
  const { payment_collection } = await post("/store/payment-collections", { cart_id: cartId })
  await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, { provider_id: provider })
  const done = await post(`/store/carts/${cartId}/complete`, {})
  expect(done.type, JSON.stringify(done).slice(0, 300)).toBe("order")
  return done.order.id as string
}

/** One booking, start to finish through the API: slot, hold, pay later, order. */
export async function bookService(
  request: APIRequestContext,
  opts: { handle?: string; sku?: string; email: string; token?: string; variantExtra?: string },
) {
  const { regionId, variantId } = await serviceVariant(request, opts.handle ?? "haircut", opts.sku ?? "HAIRCUT-30")
  const { date, slot } = await freeSlot(request, variantId, opts.variantExtra ?? "")
  const cartId = await newCart(request, regionId, opts.token)
  const hold = await holdSlot(request, cartId, variantId, slot, opts.token)
  expect(hold.ok(), `hold: ${hold.status()} ${await hold.text()}`).toBeTruthy()
  const orderId = await placeBookingOrder(request, cartId, opts.email, opts.token)
  return { orderId, cartId, regionId, variantId, slot, date }
}

/** A customer's bookings from the Store API (their own only). */
export async function myBookings(request: APIRequestContext, token: string) {
  const res = await request.get(`${API}/store/customers/me/bookings`, { headers: storeHeaders(token) })
  expect(res.ok(), `my bookings: ${res.status()}`).toBeTruthy()
  return (await res.json()).bookings as { id: string; status: string; starts_at: string; resource?: { id: string; name: string } }[]
}

/** Waits until the booking left "pending" (the order.placed subscriber confirms it). */
export async function waitBookingStatus(request: APIRequestContext, token: string, bookingId: string, status: string, seconds = 30) {
  for (let i = 0; i < seconds * 2; i++) {
    const b = (await myBookings(request, token)).find((x) => x.id === bookingId)
    if (b?.status === status) return b
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`booking ${bookingId} did not reach ${status}`)
}
