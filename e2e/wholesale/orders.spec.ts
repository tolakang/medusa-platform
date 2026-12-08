import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { API, CC, CITY, SKU, buyerToken, makeBuyer, placeOrder, readyCart, signIn, store, storeGet, storePost } from "../lib/wholesale"

// The wholesale buyer's journeys (TASKS F-246): sign-up with and without a
// company, a company waiting for approval, the spending limit, the admin's
// approval of a cart, the invoice and reorder. Desktop and phone project alike.

test("a company waiting for approval sees a notice and no shop (F-246)", async ({ page, request }) => {
  const buyer = await makeBuyer(request, { status: "pending" })
  await signIn(page, buyer)

  await expect(page.getByTestId("company-status-notice")).toBeVisible()
  await expectNoHorizontalScroll(page, "pending company")
  await checkA11y(page, "pending company")

  // The shop stays closed until the owner approves the company.
  await page.goto(`/${CC}/store`)
  await expect(page).toHaveURL(new RegExp(`/${CC}/account`))
  const token = await buyerToken(request, buyer)
  const products = await request.get(`${API}/store/products`, { headers: store(token) })
  expect(products.status()).toBe(403)
})

test("sign-up creates the account and the company (F-246)", async ({ page }) => {
  const email = `e2e-signup-${Date.now()}@b2b.test`
  await page.goto(`/${CC}/account`)
  await page.getByTestId("register-button").click()
  await page.getByTestId("email-input").fill(email)
  await page.getByTestId("first-name-input").fill("Sign")
  await page.getByTestId("last-name-input").fill("Up")
  await page.getByTestId("password-input").fill("e2e-password")
  await page.getByTestId("company-name-input").fill("Sign-up Trading")
  await page.getByTestId("company-address-input").fill("1 Test Street")
  await page.getByTestId("company-city-input").fill(CITY)
  await page.getByTestId("company-zip-input").fill("10115")
  for (const index of [0, 1]) {
    await page.getByRole("combobox").nth(index).click()
    await page.getByRole("option").first().click()
  }
  await page.getByTestId("terms-checkbox").click()
  await page.getByTestId("register-button").click()

  await expect(page.getByTestId("register-page")).toHaveCount(0, { timeout: 30_000 })
  await page.goto(`/${CC}/account/company`)
  await expect(page.getByText("Sign-up Trading").first()).toBeVisible()
})

test("sign-up with a join code joins the company (F-246)", async ({ page, request }) => {
  const admin = await makeBuyer(request, { isAdmin: true })
  const email = `e2e-join-${Date.now()}@b2b.test`
  const adminToken = await buyerToken(request, admin)
  const invite = await storePost(request, "/store/companies/me/employees", { email }, store(adminToken))
  const code = JSON.stringify(invite).match(/"(?:join_code|code|token)":"([^"]+)"/)?.[1]
  expect(code, `an invitation code in ${JSON.stringify(invite)}`).toBeTruthy()

  await page.goto(`/${CC}/account`)
  await page.getByTestId("register-button").click()
  await page.getByTestId("email-input").fill(email)
  await page.getByTestId("first-name-input").fill("Join")
  await page.getByTestId("last-name-input").fill("Er")
  await page.getByTestId("password-input").fill("e2e-password")
  await page.getByTestId("joining-checkbox").click()
  await page.getByTestId("join-code-input").fill(code!)
  await page.getByTestId("terms-checkbox").click()
  await page.getByTestId("register-button").click()

  await expect(page.getByTestId("register-page")).toHaveCount(0, { timeout: 30_000 })
  await page.goto(`/${CC}/account/company`)
  await expect(page.getByText("E2E Trading").first()).toBeVisible()
})

test("an employee over the spending limit is told so (F-246)", async ({ page, request }) => {
  const admin = await makeBuyer(request, { isAdmin: true })
  const employee = await makeBuyer(request, { companyId: admin.companyId! })
  const adminToken = await buyerToken(request, admin)
  const { employees } = await storeGet(request, "/store/companies/me/employees", store(adminToken))
  const mine = employees.find((e: { customer?: { email: string } }) => e.customer?.email === employee.email)
  expect(mine, "the employee in the company").toBeTruthy()
  await storePost(request, `/store/companies/me/employees/${mine.id}`, { spending_limit: 1 }, store(adminToken))

  await signIn(page, employee)
  await page.goto(`/${CC}/account/quick-order`)
  await page.getByTestId("quick-order-input").fill(`${SKU}, 1`)
  await page.getByTestId("quick-order-submit").click()
  await expect(page.getByTestId("quick-order-added")).toBeVisible()

  await page.goto(`/${CC}/cart`)
  await expect(page.getByText("This order exceeds your spending limit.")).toBeVisible()
  await expectNoHorizontalScroll(page, "cart over the limit")
})

test("the admin approves a cart an employee asked approval for (F-246)", async ({ page, request }) => {
  const admin = await makeBuyer(request, { isAdmin: true })
  const employee = await makeBuyer(request, { companyId: admin.companyId! })
  const adminToken = await buyerToken(request, admin)
  await storePost(request, "/store/companies/me/approval-settings", { requires_admin_approval: true }, store(adminToken))

  const token = await buyerToken(request, employee)
  const cartId = await readyCart(request, employee, token)
  await storePost(request, `/store/carts/${cartId}/approvals`, {}, store(token))

  await signIn(page, admin)
  await page.goto(`/${CC}/account/approvals`)
  const approve = page.getByRole("button", { name: "Approve" })
  await expect(approve).toBeVisible()
  await expectNoHorizontalScroll(page, "approvals")
  await checkA11y(page, "approvals")
  await approve.click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Approve" }).click()
  await expect(approve).toHaveCount(0, { timeout: 30_000 })
})

test("an order has an invoice PDF and can be reordered (F-246)", async ({ page, request }) => {
  const buyer = await makeBuyer(request)
  const { orderId } = await placeOrder(request, buyer)
  await signIn(page, buyer)

  await page.goto(`/${CC}/account/invoices`)
  await expect(page.getByTestId("invoice-row").first()).toBeVisible()
  await expectNoHorizontalScroll(page, "invoices")
  await checkA11y(page, "invoices")

  // The PDF is behind the buyer's own session.
  const pdf = await page.request.get(`/api/invoices/${orderId}`)
  expect(pdf.status()).toBe(200)
  expect(pdf.headers()["content-type"]).toContain("application/pdf")
  expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF")

  await page.goto(`/${CC}/account/orders/details/${orderId}`)
  await expect(page.getByTestId("order-invoice-link")).toBeVisible()
  await expectNoHorizontalScroll(page, "order details")
  await page.getByTestId("reorder-button").click()
  await expect(page).toHaveURL(new RegExp(`/${CC}/cart`), { timeout: 30_000 })
  await expect(page.getByRole("heading", { name: /You have \d+ items? in your cart/ })).toBeVisible()
})
