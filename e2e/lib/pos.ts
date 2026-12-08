import { expect, type APIRequestContext, type Page } from "@playwright/test"
import { API, PASSWORD, PORTAL, acceptInvite, adminGet, adminPost, uniqueEmail } from "./portal"

// Till helpers (TASKS F-162): a register with stock, a signed-in cashier, an
// open shift. Each test makes its own register and cashier, so tests can run
// in parallel (one open shift per register).

export const SKU = "SHIRT-S-BLACK" // the t-shirt from seed-initial-data
export const OPENING_CASH = 100

// The shop's stock location: "Phnom Penh" when the seed has it (the runbook's
// shop), else the first one (the CI stack's seed).
export async function shopLocation(request: APIRequestContext): Promise<{ id: string; name: string }> {
  const { stock_locations } = await adminGet(request, "/admin/stock-locations?limit=50")
  const location = stock_locations.find((l: { name: string }) => l.name === "Phnom Penh") ?? stock_locations[0]
  expect(location, "the seed has a stock location").toBeTruthy()
  return location
}

/** The store's default currency (what a shift opens in) and its default sales channel. */
export async function storeInfo(request: APIRequestContext): Promise<{ currency: string; channelId: string }> {
  const { stores } = await adminGet(request, "/admin/stores?fields=id,default_sales_channel_id,supported_currencies.*")
  const store = stores[0]
  const currencies: { currency_code: string; is_default?: boolean }[] = store.supported_currencies ?? []
  return {
    currency: (currencies.find((c) => c.is_default)?.currency_code ?? currencies[0]?.currency_code ?? "usd").toLowerCase(),
    channelId: store.default_sales_channel_id as string,
  }
}

// A register at the first stock location, in the default sales channel, with
// stock of SKU there. Returns the register's name (unique).
export async function createRegister(request: APIRequestContext): Promise<string> {
  return (await createRegisterRecord(request)).name
}

export async function createRegisterRecord(request: APIRequestContext): Promise<{ id: string; name: string; locationId: string; channelId: string }> {
  const location = await shopLocation(request)
  const { stores } = await adminGet(request, "/admin/stores")
  const channel = stores[0].default_sales_channel_id
  expect(channel, "the store has a default sales channel").toBeTruthy()

  const { inventory_items } = await adminGet(
    request,
    `/admin/inventory-items?sku=${SKU}&fields=id,location_levels.location_id`
  )
  const item = inventory_items[0]
  expect(item, `inventory item ${SKU}`).toBeTruthy()
  if (!item.location_levels?.some((l: { location_id: string }) => l.location_id === location.id)) {
    await adminPost(request, `/admin/inventory-items/${item.id}/location-levels`, {
      location_id: location.id,
      stocked_quantity: 1000,
    })
  }

  const suffix = Math.random().toString(36).slice(2, 7)
  const name = `E2E till ${suffix}`
  const { register } = await adminPost(request, "/admin/pos/registers", {
    name,
    code: `E2E-${suffix}`.toUpperCase(),
    stock_location_id: location.id,
    sales_channel_id: channel,
  })
  return { id: register.id as string, name, locationId: location.id as string, channelId: channel as string }
}

// Invite a cashier, set the password through the till's first-time form and
// land on the register picker.
export async function signInNewCashier(page: Page, request: APIRequestContext) {
  const email = uniqueEmail("till")
  const { invite_code } = await adminPost(request, "/admin/pos/cashiers", { name: "E2E Till Cashier", email })
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "First time? Set your password" }).click()
  await acceptInvite(page, email, invite_code)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
}

// The register picker of the signed-in cashier (the session of lib/pos-session.ts).
export async function gotoRegisters(page: Page) {
  await page.goto(`${PORTAL}/`)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
}

// Open a shift on the register with OPENING_CASH in the drawer.
export async function openShift(page: Page, registerName: string) {
  const card = page.locator(".card", { hasText: registerName })
  await card.getByRole("button", { name: "Open shift" }).click()
  await card.getByLabel("Cash in the drawer now").fill(String(OPENING_CASH))
  await card.getByRole("button", { name: "Open shift" }).click()
  await expect(page.getByRole("textbox", { name: "Barcode or SKU" })).toBeVisible({ timeout: 30_000 })
}

// Scan SKU with the scan field (what a USB scanner does: type, then Enter).
export async function scan(page: Page, code = SKU) {
  const field = page.getByRole("textbox", { name: "Barcode or SKU" })
  await field.fill(code)
  await field.press("Enter")
  await expect(page.getByText("✓ Added")).toBeVisible()
}

// The amount in a receipt row ("Total").
export async function receiptTotal(page: Page): Promise<number> {
  const row = page.locator("#receipt").getByText("Total", { exact: true }).locator("..")
  const text = (await row.textContent()) ?? ""
  const m = text.match(/([\d,]+\.\d{2})/)
  expect(m, `an amount in "${text}"`).toBeTruthy()
  return Number(m![1].replace(/,/g, ""))
}

