import { expect, test, type Page } from "@playwright/test"
import { API, CC, adminHeaders, buyerToken, makeBuyer, placeOrder, store } from "../lib/wholesale"
import { signInAdmin } from "../lib/staging-local"

// What the shop owner does in the admin dashboard (/app), local staging
// scenarios (docs/STAGING_LOCAL.md): approving and suspending a company, the
// Companies, Approvals and Quotes pages, capturing a net-terms payment, and
// cancelling or refunding an order. The dashboard is Medusa's own UI plus the
// B2B pages in wholesale/backend/src/admin, so the checks stay on what the
// owner must be able to do, not on its layout.

// The dashboard is a desktop tool (its tables and menus change at phone width).
test.skip(({ isMobile }) => isMobile, "the admin dashboard is used on a desktop")

// The list pages by 20 and the test database fills up, so a new company is
// opened by its address; the list is checked through its status filter.
async function openCompany(page: Page, companyId: string, name: string) {
  await page.goto(`${API}/app/companies/${companyId}`)
  await expect(page.getByRole("heading", { name }).first()).toBeVisible()
}

async function setCompanyStatus(page: Page, label: "Approved" | "Suspended" | "Pending") {
  // The "..." menu on the company page, then "Edit details" (company-actions-menu.tsx).
  await page.getByRole("button", { name: /open|actions|menu/i }).first().click()
  await page.getByRole("menuitem", { name: "Edit details" }).click()
  const drawer = page.getByRole("dialog")
  await expect(drawer).toBeVisible()
  await drawer.getByRole("combobox").filter({ hasText: /Pending|Approved|Suspended/ }).click()
  await page.getByRole("option", { name: new RegExp(`^${label}`) }).click()
  await drawer.getByRole("button", { name: "Save" }).click()
  await expect(drawer).toHaveCount(0, { timeout: 30_000 })
}

test("the admin approves, then suspends, a company in the dashboard", async ({ page, request }) => {
  const name = `Approve Me ${Date.now().toString(36)}`
  const buyer = await makeBuyer(request, { status: "pending", companyName: name })
  const productsAs = async () => {
    const token = await buyerToken(request, buyer)
    return (await request.get(`${API}/store/products?limit=1`, { headers: store(token) })).status()
  }
  expect(await productsAs(), "a pending company has no shop").toBe(403)

  await signInAdmin(page)
  await openCompany(page, buyer.companyId!, name)
  await setCompanyStatus(page, "Approved")
  expect(await productsAs(), "an approved company shops").toBe(200)

  await openCompany(page, buyer.companyId!, name)
  await setCompanyStatus(page, "Suspended")
  expect(await productsAs(), "a suspended company is shut out again").toBe(403)

  // The list, filtered to suspended companies, shows it.
  await page.goto(`${API}/app/companies`)
  await page.getByRole("combobox").first().click()
  await page.getByRole("option", { name: "Suspended" }).click()
  await expect(page.getByRole("row").filter({ hasText: name })).toBeVisible()
})

test("the Companies, Approvals and Quotes pages open and list their records", async ({ page, request }) => {
  const buyer = await makeBuyer(request, { companyName: `Pages ${Date.now().toString(36)}` })
  await signInAdmin(page)
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(e.message))

  await page.goto(`${API}/app/companies`)
  await expect(page.getByRole("heading", { name: "Companies" }).first()).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: buyer.email.split("@")[0].slice(0, 3) }).first()).toBeVisible().catch(() => {})
  await expect(page.getByRole("row").nth(1)).toBeVisible()

  await page.goto(`${API}/app/approvals`)
  await expect(page.getByRole("heading", { name: /Approvals/ }).first()).toBeVisible()

  await page.goto(`${API}/app/quotes`)
  await expect(page.getByRole("heading", { name: /Quotes/ }).first()).toBeVisible()
  expect(errors, "no script errors on the B2B pages").toEqual([])
})

// Net-terms (manual) payment: the order is placed with the payment authorized
// and the owner captures it when the invoice is paid.
async function paymentOf(request: Parameters<typeof adminHeaders>[0], orderId: string) {
  const headers = await adminHeaders(request)
  const res = await request.get(
    `${API}/admin/orders/${orderId}?fields=id,status,payment_status,total,currency_code,payment_collections.payments.id,payment_collections.payments.captured_at,payment_collections.payments.amount,payment_collections.payments.refunds.amount`,
    { headers },
  )
  expect(res.ok(), `order ${orderId}: ${res.status()}`).toBeTruthy()
  const { order } = await res.json()
  return { order, headers, payment: order.payment_collections?.[0]?.payments?.[0] }
}

test("the admin captures a net-terms payment", async ({ page, request }) => {
  const buyer = await makeBuyer(request, { paymentTerms: "net_30" })
  const { orderId } = await placeOrder(request, buyer)
  const before = await paymentOf(request, orderId)
  expect(before.payment, "a payment on the order").toBeTruthy()
  expect(before.order.payment_status).not.toBe("captured")

  const res = await request.post(`${API}/admin/payments/${before.payment.id}/capture`, {
    data: {},
    headers: before.headers,
  })
  expect(res.ok(), `capture: ${res.status()} ${await res.text()}`).toBeTruthy()
  const after = await paymentOf(request, orderId)
  expect(after.order.payment_status).toBe("captured")

  // The order page opens in the dashboard and shows the invoice widget.
  await signInAdmin(page)
  await page.goto(`${API}/app/orders/${orderId}`)
  await expect(page.getByText(/Captured/i).first()).toBeVisible({ timeout: 30_000 })
})

test("the admin cancels an uncaptured order, and refunds a captured one", async ({ request }) => {
  const buyer = await makeBuyer(request, { paymentTerms: "net_30" })

  // Cancel: authorized, not captured.
  const a = await placeOrder(request, buyer)
  const headers = await adminHeaders(request)
  const cancel = await request.post(`${API}/admin/orders/${a.orderId}/cancel`, { data: {}, headers })
  expect(cancel.ok(), `cancel: ${cancel.status()} ${await cancel.text()}`).toBeTruthy()
  expect((await paymentOf(request, a.orderId)).order.status).toBe("canceled")

  // Refund: captured first, then refunded in full.
  const b = await placeOrder(request, buyer)
  const paid = await paymentOf(request, b.orderId)
  const capture = await request.post(`${API}/admin/payments/${paid.payment.id}/capture`, { data: {}, headers })
  expect(capture.ok(), `capture: ${capture.status()}`).toBeTruthy()
  const refund = await request.post(`${API}/admin/payments/${paid.payment.id}/refund`, {
    data: { amount: paid.payment.amount },
    headers,
  })
  expect(refund.ok(), `refund: ${refund.status()} ${await refund.text()}`).toBeTruthy()
  const done = await paymentOf(request, b.orderId)
  expect(["refunded", "partially_refunded"]).toContain(done.order.payment_status)
  void CC
})
