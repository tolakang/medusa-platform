import { expect, test, type APIRequestContext, type Page } from "@playwright/test"
import { API, adminPost } from "./portal"

// Admin dashboard journeys shared by the backends with the Cambodian
// address widgets (TASKS T-06a, T-06d). The dashboard is served by the
// backend (ADMIN_URL, http://backend:9000/app); the admin user is created by
// scripts/test/lib/stack.sh and passed in by scripts/test/e2e.sh. The
// widgets share backend/src/admin/components/kh-address-editor.tsx.
// Accessibility is not checked here: the dashboard is Medusa's own UI.

// PK: the seeded key on the local staging (scripts/staging-local.sh); the test stack sets pk_e2e_<category>.
const PK = () => process.env.PK ?? `pk_e2e_${(process.env.CATEGORY ?? "").replace(/-/g, "_")}`
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

async function signIn(page: Page) {
  await page.goto(`${API}/app/login`)
  await page.locator('input[name="email"]').fill(process.env.ADMIN_EMAIL ?? "")
  await page.locator('input[name="password"]').fill(process.env.ADMIN_PASSWORD ?? "")
  await page.getByRole("button", { name: "Continue with Email" }).click()
  await expect(page).not.toHaveURL(/\/login/)
}

// The widget's card: the innermost element holding its heading and its
// Save button.
const widget = (page: Page, title: RegExp) =>
  page
    .locator("div")
    .filter({ has: page.getByRole("heading", { name: title }) })
    .filter({ has: page.getByRole("button", { name: "Save address" }) })
    .last()

// Fill the editor with a Daun Penh address (postal code 120200 fills in),
// save it, reload and check it was stored.
async function saveDaunPenh(page: Page, title: RegExp, after: RegExp = title) {
  const card = widget(page, title)
  await expect(card).toBeVisible()
  const street = `#${unique()}, St 13`
  await card.getByPlaceholder("#12, St 310").fill(street)
  await card.getByRole("combobox").nth(0).click()
  await page.getByRole("option", { name: /^Phnom Penh ·/ }).click()
  await card.getByRole("combobox").nth(1).click()
  await page.getByRole("option", { name: /^Khan Daun Penh ·/ }).click()
  const inputs = card.getByRole("textbox")
  await expect(inputs.last()).toHaveValue("120200")
  await card.getByRole("button", { name: "Save address" }).click()
  await expect(page.getByText("Address saved").first()).toBeVisible()

  await page.reload()
  const again = widget(page, after)
  await expect(again.getByPlaceholder("#12, St 310")).toHaveValue(street)
  await expect(again.getByRole("combobox").nth(1)).toContainText("Khan Daun Penh")
  await expect(again.getByRole("textbox").last()).toHaveValue("120200")
}

// A guest order with a Chamkar Mon address, through the Store API (as
// scripts/test/smoke/shop.mjs).
async function placeOrder(request: APIRequestContext) {
  const headers = { "x-publishable-api-key": PK() }
  const get = async (path: string) => {
    const res = await request.get(API + path, { headers })
    expect(res.ok(), `${path}: ${res.status()}`).toBeTruthy()
    return res.json()
  }
  const post = async (path: string, data: object) => {
    const res = await request.post(API + path, { headers, data })
    expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
    return res.json()
  }
  const { regions } = await get("/store/regions")
  const region = regions.find((r: { countries?: { iso_2: string }[] }) =>
    r.countries?.some((c) => c.iso_2 === "kh"),
  )
  const { products } = await get(
    `/store/products?handle=t-shirt&region_id=${region.id}&fields=*variants`,
  )
  // The booking shop of the local staging is seeded as the runbook says (no goods).
  if (!products[0]) return null
  const { cart } = await post("/store/carts", { region_id: region.id })
  await post(`/store/carts/${cart.id}/line-items`, {
    variant_id: products[0].variants[0].id,
    quantity: 1,
  })
  const address = {
    first_name: "E2E",
    last_name: "Admin",
    address_1: "#111, St 310",
    province: "Phnom Penh",
    city: "Khan Chamkar Mon",
    postal_code: "120100",
    country_code: "kh",
    phone: "012 345 678",
  }
  await post(`/store/carts/${cart.id}`, {
    shipping_address: address,
    billing_address: address,
    email: `e2e-admin-${unique()}@example.com`,
  })
  const { shipping_options } = await get(`/store/shipping-options?cart_id=${cart.id}`)
  await post(`/store/carts/${cart.id}/shipping-methods`, { option_id: shipping_options[0].id })
  const { payment_collection } = await post("/store/payment-collections", { cart_id: cart.id })
  await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
    provider_id: "pp_system_default",
  })
  const completed = await post(`/store/carts/${cart.id}/complete`, {})
  expect(completed.type).toBe("order")
  return completed.order.id as string
}

export function adminJourneys() {
  test("@smoke admin saves a stock location's Cambodian address", async ({ page, request }) => {
    // Widget zone location.details.side (backend/src/admin/widgets/location-kh-address.tsx).
    // Its own location, so parallel runs don't edit the same one.
    const { stock_location } = await adminPost(request, "/admin/stock-locations", {
      name: `E2E Store ${unique()}`,
      address: { address_1: "#1, St 1", country_code: "kh" },
    })
    await signIn(page)
    // The locations list opens a location from its table row.
    await page.goto(`${API}/app/settings/locations`)
    // A kept database (local staging) has more locations than the first page shows: open by URL then.
    const row = page.getByRole("row").filter({ hasText: stock_location.name }).first()
    if (await row.waitFor({ timeout: 10_000 }).then(() => true, () => false)) await row.click()
    else await page.goto(`${API}/app/settings/locations/${stock_location.id}`)
    await expect(page).toHaveURL(new RegExp(`/settings/locations/${stock_location.id}`))
    await saveDaunPenh(page, /^Cambodian address$/)
  })

  test("@smoke admin adds a customer's Cambodian address", async ({ page, request }) => {
    // Widget zone customer.details (backend/src/admin/widgets/customer-kh-address.tsx).
    const { customer } = await adminPost(request, "/admin/customers", {
      email: `e2e-customer-${unique()}@example.com`,
      first_name: "E2E",
      last_name: "Customer",
    })
    await signIn(page)
    await page.goto(`${API}/app/customers/${customer.id}`)
    await saveDaunPenh(page, /^Add a Cambodian address$/, /^Cambodian address$/)
  })

  test("@smoke admin corrects an order's Cambodian address", async ({ page, request }) => {
    // Widget zone order.details.side (backend/src/admin/widgets/order-kh-address.tsx).
    const orderId = await placeOrder(request)
    test.skip(!orderId, "no t-shirt in this shop's seed (the runbook's booking seed has no goods)")
    await signIn(page)
    await page.goto(`${API}/app/orders/${orderId}`)
    await saveDaunPenh(page, /^Cambodian shipping address$/)
  })
}
