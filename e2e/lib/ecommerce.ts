import { expect, type APIRequestContext, type Page } from "@playwright/test"
import { API, PASSWORD, adminGet, adminPost, uniqueEmail } from "./portal"
import { CAPTCHA_HEADERS, testIp, verifiedCustomer } from "./shop-account"
import { addTShirt, fillCambodianAddress, finishCheckout } from "./shop"

// Helpers for the ecommerce category's own scenario specs (flows.spec.ts runs
// on the CI stack and on the local staging; staging-local.spec.ts only on the
// local staging, docs/STAGING_LOCAL.md).
export { API, PASSWORD, adminGet, adminPost, uniqueEmail, verifiedCustomer, CAPTCHA_HEADERS, testIp }
// The seeded key on the local staging (PK), or the test stack's pk_e2e_<category> (the POS shop reuses these helpers).
export const PK = () => process.env.PK ?? `pk_e2e_${(process.env.CATEGORY ?? "ecommerce").replace(/-/g, "_")}`
export const storeHeaders = (token?: string) => ({
  "x-publishable-api-key": PK(),
  ...(token ? { authorization: `Bearer ${token}` } : {}),
})

/** A guest places a pay-later order in the browser; returns its id and the confirmation URL. */
export async function placePayLaterOrder(page: Page, email: string | null = `guest-${Date.now()}@example.com`) {
  await addTShirt(page)
  await page.goto("/kh/cart")
  await page.getByTestId("checkout-button").click()
  await fillCambodianAddress(page, email)
  await page.getByTestId("submit-address-button").click()
  await finishCheckout(page)
  const url = page.url()
  const id = /\/order\/([^/]+)\/confirmed/.exec(url)?.[1]
  expect(id, `order id in ${url}`).toBeTruthy()
  return { id: id!, url, email }
}

/** The visible one of several elements sharing a testid (desktop and phone variants). */
export const visible = (page: Page, id: string) => page.locator(`[data-testid="${id}"]:visible`).first()

/** Signs a verified customer in through the sign-in form. */
export async function signInCustomer(page: Page, who: { email: string; password?: string }) {
  await page.goto("/kh/account")
  await page.getByTestId("email-input").fill(who.email)
  await page.getByTestId("password-input").fill(who.password ?? PASSWORD)
  await page.getByTestId("sign-in-button").click()
  // account-page also wraps the sign-in form: wait for the signed-in overview.
  await expect(page.getByTestId("welcome-message")).toBeAttached()
  // Next.js swaps the <title> after the signed-in render streams in; an
  // accessibility scan right after sign-in can land in between (CI, phone).
  await expect(page).toHaveTitle(/Account/)
}

/** A customer's Bearer token from the API (sign-in route). */
export async function customerToken(request: APIRequestContext, who: { email: string; password?: string }) {
  const res = await request.post(`${API}/auth/customer/emailpass`, {
    data: { email: who.email, password: who.password ?? PASSWORD },
    headers: { ...CAPTCHA_HEADERS, ...testIp() },
  })
  expect(res.ok(), `sign-in: ${res.status()} ${await res.text()}`).toBeTruthy()
  return (await res.json()).token as string
}

/** The Cambodia region and the demo T-shirt's first variant, from the Store API. */
export async function demoVariant(request: APIRequestContext) {
  const regions = await (await request.get(`${API}/store/regions`, { headers: storeHeaders() })).json()
  const region = regions.regions.find((r: { countries?: { iso_2: string }[] }) => r.countries?.some((c) => c.iso_2 === "kh"))
  const { products } = await (
    await request.get(`${API}/store/products?handle=t-shirt&region_id=${region.id}&fields=*variants`, { headers: storeHeaders() })
  ).json()
  return { region, variantId: products[0].variants[0].id as string }
}

/** A signed-in customer's own order through the Store API (cart to order, pay later). */
export async function apiOrder(request: APIRequestContext, token: string) {
  const { region, variantId } = await demoVariant(request)
  const h = storeHeaders(token)
  const post = async (path: string, data: object) => {
    const res = await request.post(API + path, { headers: h, data })
    expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
    return res.json()
  }
  const { cart } = await post("/store/carts", { region_id: region.id })
  await post(`/store/carts/${cart.id}/line-items`, { variant_id: variantId, quantity: 1 })
  const address = {
    first_name: "E2E", last_name: "Buyer", address_1: "#111, St 310", province: "Phnom Penh",
    city: "Khan Chamkar Mon", postal_code: "120100", country_code: "kh", phone: "012 345 678",
  }
  await post(`/store/carts/${cart.id}`, { shipping_address: address, billing_address: address })
  const { shipping_options } = await (await request.get(`${API}/store/shipping-options?cart_id=${cart.id}`, { headers: h })).json()
  await post(`/store/carts/${cart.id}/shipping-methods`, { option_id: shipping_options[0].id })
  const { payment_collection } = await post("/store/payment-collections", { cart_id: cart.id })
  await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, { provider_id: "pp_system_default" })
  const done = await post(`/store/carts/${cart.id}/complete`, {})
  expect(done.type).toBe("order")
  return done.order.id as string
}
