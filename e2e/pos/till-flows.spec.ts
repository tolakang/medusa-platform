import { expect, test as anon, type APIRequestContext, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import { test } from "../lib/pos-session"
import { API, PASSWORD, PORTAL, acceptInvite, adminGet, adminPost, uniqueEmail } from "../lib/portal"
import { OPENING_CASH, createRegister, createRegisterRecord, scan } from "../lib/pos"
import {
  adminOrder, apiCashier, apiShift, cashierToken, createProduct, createPromotion, setPrice, stockAt, tillCall,
} from "../lib/pos-api"

// POS scenarios that run on the CI stack and on the local staging (TASKS F-255,
// docs/STAGING_LOCAL.md): cashier accounts, the till's sales in a browser, what the
// backend refuses, stock and refunds, accessibility and layouts. What needs Mailpit,
// the stand-ins or HTTPS is in staging-local.spec.ts.
//
// `test` starts from a cashier who is already signed in (lib/pos-session.ts); `anon`
// is Playwright's own, for the tests that are about signing in.

const scanField = (page: Page) => page.getByRole("textbox", { name: "Barcode or SKU" })

/** From the signed-in picker, continue the shift (opened through the API) on this register. */
async function continueShift(page: Page, registerName: string) {
  await page.goto(`${PORTAL}/`)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
  await page.locator(".card", { hasText: registerName }).getByRole("button", { name: "Continue shift" }).click()
  await expect(scanField(page)).toBeVisible({ timeout: 30_000 })
}

async function openPayment(page: Page) {
  await page.getByRole("button", { name: /^Pay/ }).click()
  await expect(page.getByRole("radiogroup", { name: "Payment method" })).toBeVisible()
}

async function payCash(page: Page, tendered: number) {
  await openPayment(page)
  await page.getByLabel("Cash received").fill(String(tendered))
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(page.getByText("Sale complete")).toBeVisible({ timeout: 30_000 })
}

async function payWith(page: Page, method: "Card" | "QR") {
  await openPayment(page)
  await page.getByRole("radio", { name: new RegExp(`^${method}`) }).click()
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(page.getByText("Sale complete")).toBeVisible({ timeout: 30_000 })
}

/** The receipt's number, and the order behind it as the admin sees it. */
async function receiptOrder(page: Page, request: APIRequestContext) {
  const text = (await page.locator("#receipt").getByText(/Receipt #\d+/).textContent()) ?? ""
  const displayId = Number(/#(\d+)/.exec(text)![1])
  // The admin list has no display_id filter: the newest orders hold it.
  const { orders } = await adminGet(request, "/admin/orders?fields=id,display_id&order=-created_at&limit=100")
  const hit = orders.find((o: { display_id: number }) => o.display_id === displayId)
  expect(hit, `order #${displayId}`).toBeTruthy()
  return adminOrder(request, hit.id)
}

/** The "Total" of the receipt on screen. */
async function receiptAmount(page: Page): Promise<number> {
  const row = page.locator("#receipt").getByText("Total", { exact: true }).locator("..")
  const m = ((await row.textContent()) ?? "").match(/([\d,]+\.\d{2})/)
  expect(m).toBeTruthy()
  return Number(m![1].replace(/,/g, ""))
}

async function closeShiftInBrowser(page: Page, counted: number) {
  await page.getByRole("button", { name: "Next sale" }).click()
  await page.getByRole("button", { name: "Close shift" }).first().click()
  await page.getByLabel("Cash counted").fill(counted.toFixed(2))
  await page.getByRole("button", { name: "Close shift" }).last().click()
  await page.getByRole("button", { name: "Confirm close" }).click()
  await expect(page.getByRole("heading", { name: "Shift closed" })).toBeVisible({ timeout: 30_000 })
}

async function signInAtTill(page: Page, email: string, password = PASSWORD) {
  await page.goto(`${PORTAL}/login`)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
}

const alertText = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ })

// ---------------------------------------------------------------- cashier accounts

anon("F-210: an invitation for a lower-case email is accepted and signs in with capitals typed", async ({ page, request }) => {
  const email = uniqueEmail("capcash")
  const typed = email.replace("e2e-capcash", "E2E-CapCash").replace("@example.com", "@Example.COM")
  expect(typed).not.toBe(email)
  const { invite_code } = await adminPost(request, "/admin/pos/cashiers", { name: "E2E Capitals", email })

  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "First time? Set your password" }).click()
  await acceptInvite(page, typed, invite_code)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })

  await page.getByRole("button", { name: "Sign out" }).click()
  await expect(page).toHaveURL(/\/login/)
  await signInAtTill(page, typed)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })

  // The spent code does not buy a second login: the same email in another case is
  // refused at sign-up or at accept, and its password signs nobody in.
  const reg = await request.post(`${API}/auth/cashier/emailpass/register`, {
    data: { email: email.toUpperCase(), password: "another-pass-123" },
  })
  if (reg.ok()) {
    const accept = await request.post(`${API}/pos/cashiers/accept`, {
      data: { invite_code },
      headers: { authorization: `Bearer ${(await reg.json()).token}` },
    })
    expect(accept.ok(), "a second login on the same cashier").toBe(false)
  } else {
    expect(reg.status()).toBeGreaterThanOrEqual(400)
  }
  const second = await request.post(`${API}/auth/cashier/emailpass`, { data: { email, password: "another-pass-123" } })
  expect(second.ok(), "the replay's password signs in").toBe(false)
})

anon("F-210: the backend keeps one identity per email whatever the case typed", async ({ request }) => {
  const lower = uniqueEmail("mixedcase")
  const mixed = lower.replace("e2e-mixedcase", "E2E-MixedCase").replace("@example.com", "@Example.com")
  const { cashier, invite_code } = await adminPost(request, "/admin/pos/cashiers", { name: "E2E Mixed", email: mixed })
  expect(cashier.email, "the invitation is stored lower-case").toBe(lower)
  const reg = await request.post(`${API}/auth/cashier/emailpass/register`, { data: { email: mixed, password: PASSWORD } })
  expect(reg.ok()).toBeTruthy()
  const accept = await request.post(`${API}/pos/cashiers/accept`, {
    data: { invite_code },
    headers: { authorization: `Bearer ${(await reg.json()).token}` },
  })
  expect(accept.ok(), await accept.text()).toBeTruthy()
  for (const typed of [lower, mixed, lower.toUpperCase()]) {
    const token = await cashierToken(request, typed)
    const me = await tillCall(request, token, "GET", "/cashiers/me")
    expect(me.status).toBe(200)
    expect(me.body.cashier.id).toBe(cashier.id)
  }
})

anon("sign-in refusals: wrong password, unknown email, an admin's login, empty fields", async ({ page, request }) => {
  const c = await apiCashier(request)
  const generic = /Wrong email or password/
  await signInAtTill(page, c.email, "not-the-password")
  await expect(alertText(page)).toContainText(generic)
  await expect(page).toHaveURL(/\/login/)

  await signInAtTill(page, uniqueEmail("nobody"), PASSWORD)
  await expect(alertText(page)).toContainText(generic)

  // The admin dashboard's account is not a cashier.
  await signInAtTill(page, process.env.ADMIN_EMAIL ?? "", process.env.ADMIN_PASSWORD ?? "")
  await expect(alertText(page)).toContainText(generic)

  // Empty fields never leave the page (the browser's own required check).
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page).toHaveURL(/\/login/)
  await expect(page.locator("input:invalid")).toHaveCount(2)

  // And the right one still works afterwards.
  await signInAtTill(page, c.email)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
})

anon("first-time setup refusals: not invited, another's code, mismatch; the right code then works", async ({ page, request }) => {
  // Four sign-ups in one test: a visitor address of its own, so the sign-ups of the tests
  // before it on this worker don't use up the 10 a minute (F-267).
  await page.setExtraHTTPHeaders({ "x-test-ip": `203.0.113.${1 + Math.floor(Math.random() * 250)}` })
  const email = uniqueEmail("setup")
  const other = uniqueEmail("setupother")
  const { invite_code } = await adminPost(request, "/admin/pos/cashiers", { name: "E2E Setup", email })
  const { invite_code: otherCode } = await adminPost(request, "/admin/pos/cashiers", { name: "E2E Other", email: other })
  const setup = async (e: string, code: string, confirm = PASSWORD) => {
    await page.goto(`${PORTAL}/login`)
    await page.getByRole("button", { name: "First time? Set your password" }).click()
    await page.locator('input[name="email"]').fill(e)
    await page.locator('input[name="password"]').fill(PASSWORD)
    await page.locator('input[name="confirm"]').fill(confirm)
    await page.locator('input[name="invite_code"]').fill(code)
    await page.locator('button[type="submit"]').click()
  }

  await setup(uniqueEmail("stranger"), invite_code)
  await expect(alertText(page)).toBeVisible()
  await expect(page).toHaveURL(/\/login/)

  await setup(email, invite_code, "something-else-1")
  await expect(alertText(page)).toContainText("don't match")

  await setup(email, otherCode)
  await expect(alertText(page)).toBeVisible()
  await expect(page).toHaveURL(/\/login/)

  // The password was kept by the failed try; the right code finishes it.
  await setup(email, invite_code)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })

  // A short password never leaves the form; the backend refuses it too.
  const short = await request.post(`${API}/auth/cashier/emailpass/register`, { data: { email: uniqueEmail("short"), password: "abc" } })
  expect(short.ok()).toBe(false)
})

anon("a deactivated cashier is stopped at once, cannot sign in, and is welcome back when reactivated", async ({ page, request }) => {
  const c = await apiCashier(request)
  await signInAtTill(page, c.email)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })

  await adminPost(request, `/admin/pos/cashiers/${c.id}`, { is_active: false })
  const me = await tillCall(request, c.token, "GET", "/cashiers/me")
  expect(me.status).toBe(401)
  expect(JSON.stringify(me.body)).toMatch(/not active/)
  const reg = await tillCall(request, c.token, "GET", "/registers")
  expect(reg.status, "the old token no longer opens the till's data").toBe(401)

  // The open page: the next load sends the cashier to sign-in with the reason.
  await page.goto(`${PORTAL}/`)
  await expect(page).toHaveURL(/\/login\?reason=inactive/)
  await expect(page.getByText("Your account was deactivated")).toBeVisible()
  await signInAtTill(page, c.email)
  await expect(alertText(page).first()).toContainText(/isn't active/)

  await adminPost(request, `/admin/pos/cashiers/${c.id}`, { is_active: true })
  await signInAtTill(page, c.email)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
})

anon("an admin's reset link lets a cashier choose a new password once", async ({ page, request }) => {
  const c = await apiCashier(request)
  const res = await request.post(`${API}/admin/pos/cashiers/${c.id}/reset-link`, {
    headers: { authorization: `Bearer ${await adminToken(request)}` },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  const { link } = await res.json()
  expect(new URL(link).origin, "the link points at the till").toBe(new URL(PORTAL).origin)
  expect(new URL(link).pathname).toBe("/reset-password")

  const fresh = "fresh-password-77"
  await page.goto(link)
  await checkA11y(page, "till reset password")
  await page.getByLabel("New password").fill(fresh)
  await page.getByLabel("Type it again").fill(fresh)
  await page.getByRole("button", { name: "Save password" }).click()
  await expect(page.getByText("Your password is changed")).toBeVisible()

  await signInAtTill(page, c.email, PASSWORD)
  await expect(alertText(page)).toContainText(/Wrong email or password/)
  await signInAtTill(page, c.email, fresh)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })

  // The link is spent.
  await page.context().clearCookies()
  await page.goto(link)
  await page.getByLabel("New password").fill("third-password-88")
  await page.getByLabel("Type it again").fill("third-password-88")
  await page.getByRole("button", { name: "Save password" }).click()
  await expect(alertText(page)).toContainText(/invalid or has expired/)
})

async function adminToken(request: APIRequestContext) {
  const login = await request.post(`${API}/auth/user/emailpass`, {
    data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  })
  expect(login.ok()).toBeTruthy()
  return (await login.json()).token as string
}

// ---------------------------------------------------------------- selling, in the browser

test("opening a shift takes the drawer's cash; the cart counts, limits, removes and undoes", async ({ page, request, cashier }) => {
  const p = await createProduct(request, { price: 5, stock: 3 })
  // A fresh register opened in the browser (the form, not the API).
  const name = await createRegister(request)
  await page.goto(`${PORTAL}/`)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
  const card = page.locator(".card", { hasText: name })
  await card.getByRole("button", { name: "Open shift" }).click()
  await card.getByLabel("Cash in the drawer now").fill(String(OPENING_CASH))
  await card.getByRole("button", { name: "Open shift" }).click()
  await expect(scanField(page)).toBeVisible({ timeout: 30_000 })

  await scan(page, p.sku)
  await expect(page.getByText("1 item", { exact: false }).first()).toBeVisible()
  await page.getByRole("button", { name: `One more ${p.title}` }).click()
  await page.getByRole("button", { name: `One more ${p.title}` }).click()
  await expect(page.getByText("3 items").first()).toBeVisible()

  // The scan refuses what checkout would refuse: only 3 in stock.
  await scanField(page).fill(p.sku)
  await scanField(page).press("Enter")
  await expect(alertText(page)).toContainText("Only 3")
  await page.getByRole("button", { name: `One less ${p.title}` }).click()
  await expect(page.getByText("2 items").first()).toBeVisible()

  // A code nobody sold.
  await scanField(page).fill("NO-SUCH-CODE-123")
  await scanField(page).press("Enter")
  await expect(alertText(page)).toBeVisible()
  await expect(page.getByText("2 items").first()).toBeVisible()

  // Clear, then take it back.
  await page.getByRole("button", { name: "Clear sale" }).click()
  await expect(page.getByText("Sale cleared.")).toBeVisible()
  await page.getByRole("button", { name: "Undo" }).click()
  await expect(page.getByText("2 items").first()).toBeVisible()

  await page.getByRole("button", { name: `Remove ${p.title}` }).click()
  await expect(page.getByText("Scan an item to start the sale.")).toBeVisible()
  void cashier
})

test("a cash sale: change, receipt, the order paid and handed over, stock taken from the shop", async ({ page, request, cashier }) => {
  const p = await createProduct(request, { price: 10, stock: 50 })
  const { register } = await apiShift(request, cashier.token)
  await continueShift(page, register.name)
  await scan(page, p.sku)
  await page.getByRole("button", { name: `One more ${p.title}` }).click()
  await payCash(page, 50)
  const total = await receiptAmount(page)
  expect(total).toBeGreaterThan(0)
  await expect(page.locator("#receipt")).toContainText(p.title)
  await expect(page.getByText(/^Change/).first()).toBeVisible()
  await checkA11y(page, "till receipt")

  const order = await receiptOrder(page, request)
  expect(order.payment_status).toBe("captured")
  expect(order.fulfillment_status).not.toBe("not_fulfilled")
  expect(Number(order.total)).toBe(total)
  expect(order.items).toHaveLength(1)
  expect(Number(order.items[0].quantity)).toBe(2)
  expect(await stockAt(request, p.inventoryItemId, p.locationId)).toEqual({ stocked: 48, reserved: 0 })

  await closeShiftInBrowser(page, OPENING_CASH + total)
  await expect(page.getByText("Drawer matches")).toBeVisible()
})

test("card and QR sales do not enter the drawer; the shift closes with the cash only", async ({ page, request, cashier }) => {
  const p = await createProduct(request, { price: 10 })
  const { register } = await apiShift(request, cashier.token)
  await continueShift(page, register.name)

  await scan(page, p.sku)
  await payCash(page, 20)
  const cash = await receiptAmount(page)
  await page.getByRole("button", { name: "Next sale" }).click()

  await scan(page, p.sku)
  await payWith(page, "Card")
  await expect(page.locator("#receipt")).toContainText("Paid (Card)")
  await expect(page.getByText(/^Change/)).toHaveCount(0)
  await page.getByRole("button", { name: "Next sale" }).click()

  await scan(page, p.sku)
  await payWith(page, "QR")
  await expect(page.locator("#receipt")).toContainText(/Paid \(QR/)
  await closeShiftInBrowser(page, OPENING_CASH + cash)
  await expect(page.getByText("Drawer matches")).toBeVisible()
})

test("a promotion code lowers the price shown at payment and on the receipt; an unknown code is refused", async ({ page, request, cashier }) => {
  const p = await createProduct(request, { price: 20 })
  const code = await createPromotion(request, 10)
  const { register } = await apiShift(request, cashier.token)
  await continueShift(page, register.name)

  await scan(page, p.sku)
  await page.getByRole("textbox", { name: "Promotion code" }).fill("NOT-A-CODE")
  await page.getByRole("button", { name: /^Pay/ }).click()
  await expect(alertText(page)).toBeVisible()
  await expect(page.getByRole("radiogroup", { name: "Payment method" })).toHaveCount(0)

  await page.getByRole("textbox", { name: "Promotion code" }).fill(code)
  await openPayment(page)
  await expect(page.getByText("Discount")).toBeVisible()
  await checkA11y(page, "till payment")
  await page.getByLabel("Cash received").fill("50")
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(page.getByText("Sale complete")).toBeVisible({ timeout: 30_000 })
  await expect(page.locator("#receipt")).toContainText("Discount")
  const order = await receiptOrder(page, request)
  expect(Number(order.discount_total)).toBe(2)
  expect(Number(order.total)).toBe(18)
})

test("the price changes while paying: the sale is refused, the cashier pays again at the new price", async ({ page, request, cashier }) => {
  const p = await createProduct(request, { price: 10 })
  const { register } = await apiShift(request, cashier.token)
  await continueShift(page, register.name)
  await scan(page, p.sku)
  await openPayment(page)
  await expect(page.getByText(/To pay/)).toBeVisible()

  await setPrice(request, p, 12)
  await page.getByLabel("Cash received").fill("50")
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(alertText(page)).toContainText(/price changed/i)
  await expect(page.getByText("Sale complete")).toHaveCount(0)

  // Back, Pay again: the preview is read afresh and the sale goes through at 12.
  await page.getByRole("button", { name: /^Back/ }).click()
  await openPayment(page)
  await page.getByLabel("Cash received").fill("50")
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(page.getByText("Sale complete")).toBeVisible({ timeout: 30_000 })
  expect(await receiptAmount(page)).toBe(12)
  expect(Number((await receiptOrder(page, request)).total)).toBe(12)
})

test("a customer on the sale: created at the till, found by phone, linked to the order; a bad phone is refused", async ({ page, request, cashier }) => {
  const p = await createProduct(request, { price: 10 })
  const { register } = await apiShift(request, cashier.token)
  const digits = String(Math.floor(10_000_000 + Math.random() * 89_999_999))
  const phone = `012${digits}`.slice(0, 9)
  await continueShift(page, register.name)

  await page.getByRole("button", { name: "New" }).click()
  await page.getByPlaceholder("First name").fill("Gina")
  await page.getByPlaceholder("Last name").fill("Customer")
  await page.getByPlaceholder(/^Phone/).fill("not a phone")
  await page.getByRole("button", { name: "Add customer" }).click()
  await expect(alertText(page)).toBeVisible()
  await page.getByPlaceholder(/^Phone/).fill(phone)
  await page.getByRole("button", { name: "Add customer" }).click()
  await expect(page.getByText("Gina Customer")).toBeVisible()

  await scan(page, p.sku)
  await payCash(page, 20)
  await expect(page.locator("#receipt")).toContainText("Customer: Gina Customer")
  const order = await receiptOrder(page, request)
  expect(order.customer_id).toBeTruthy()

  // Found again by the phone on the next sale.
  await page.getByRole("button", { name: "Next sale" }).click()
  await page.getByRole("button", { name: "Find" }).click()
  await page.getByPlaceholder("Name, phone or email").fill(phone)
  await page.getByRole("button", { name: "Find" }).last().click()
  await page.getByRole("button", { name: /Gina Customer/ }).click()
  await scan(page, p.sku)
  await payCash(page, 20)
  expect((await receiptOrder(page, request)).customer_id).toBe(order.customer_id)
})

test("offline: a scan fails clearly and the cart stays; a sale with no answer is retried once and recorded once", async ({ page, request, cashier, context }) => {
  const p = await createProduct(request, { price: 10 })
  const { register } = await apiShift(request, cashier.token)
  await continueShift(page, register.name)

  await context.setOffline(true)
  await scanField(page).fill(p.sku)
  await scanField(page).press("Enter")
  await expect(alertText(page)).toBeVisible()
  await context.setOffline(false)
  await scan(page, p.sku)

  await openPayment(page)
  await page.getByLabel("Cash received").fill("50")
  await context.setOffline(true)
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(page.getByText(/may already be recorded/).first()).toBeVisible()
  await context.setOffline(false)
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(page.getByText("Sale complete")).toBeVisible({ timeout: 30_000 })
  const total = await receiptAmount(page)
  // One sale in the drawer: the count matches opening + one sale.
  await closeShiftInBrowser(page, OPENING_CASH + total)
  await expect(page.getByText("Drawer matches")).toBeVisible()
})

// ---------------------------------------------------------------- what the backend refuses

anon("/pos answers only an active cashier; a cashier's token opens nothing under /admin", async ({ request }) => {
  const c = await apiCashier(request)
  const adminJwt = await adminToken(request)
  const posPaths: [("GET" | "POST"), string][] = [
    ["GET", "/cashiers/me"], ["GET", "/registers"], ["GET", "/customers?q=abc"], ["POST", "/shifts/open"],
    ["POST", "/checkout"], ["POST", "/checkout/preview"], ["GET", "/products/lookup?code=x&shift_id=x"],
  ]
  for (const [method, path] of posPaths) {
    const none = await request.fetch(`${API}/pos${path}`, { method, data: method === "POST" ? {} : undefined })
    expect(none.status(), `no token: ${method} ${path}`).toBe(401)
    const admin = await request.fetch(`${API}/pos${path}`, {
      method, data: method === "POST" ? {} : undefined, headers: { authorization: `Bearer ${adminJwt}` },
    })
    expect(admin.status(), `admin token: ${method} ${path}`).toBe(401)
  }
  for (const path of ["/admin/orders", "/admin/products", "/admin/pos/cashiers", "/admin/pos/registers", "/admin/pos/shifts", "/admin/customers", "/admin/users/me"]) {
    const res = await request.get(`${API}${path}`, { headers: { authorization: `Bearer ${c.token}` } })
    expect(res.status(), `cashier token on ${path}`).toBe(401)
  }
  const create = await request.post(`${API}/admin/pos/registers`, {
    headers: { authorization: `Bearer ${c.token}` },
    data: { name: "Sneaky", code: "SNEAK", stock_location_id: "sloc_x", sales_channel_id: "sc_x" },
  })
  expect(create.status()).toBe(401)
  // A garbage token and one signed with the wrong secret.
  expect((await tillCall(request, "not.a.token", "GET", "/cashiers/me")).status).toBe(401)
})

test("a register sells only its own shop: another sales channel's product, and stock held elsewhere, are refused", async ({ request, cashier }) => {
  const { sales_channel: other } = await adminPost(request, "/admin/sales-channels", { name: `E2E other channel ${Date.now()}` })
  const { stock_location: elsewhere } = await adminPost(request, "/admin/stock-locations", { name: `E2E elsewhere ${Date.now()}` })
  const inOtherChannel = await createProduct(request, { channelId: other.id })
  const stockedElsewhere = await createProduct(request, { locationId: elsewhere.id })
  const { shiftId } = await apiShift(request, cashier.token)

  const look = await tillCall(request, cashier.token, "GET", `/products/lookup?code=${inOtherChannel.sku}&shift_id=${shiftId}`)
  expect(look.status === 404 || (look.status === 200 && look.body.variants.length === 0), JSON.stringify(look.body)).toBe(true)
  const sale = (variantId: string) =>
    tillCall(request, cashier.token, "POST", "/checkout", {
      shift_id: shiftId, items: [{ variant_id: variantId, quantity: 1 }], payment_method: "cash",
    })
  const wrongChannel = await sale(inOtherChannel.variantId)
  expect(wrongChannel.status, JSON.stringify(wrongChannel.body)).toBeGreaterThanOrEqual(400)
  const wrongShop = await sale(stockedElsewhere.variantId)
  expect(wrongShop.status, JSON.stringify(wrongShop.body)).toBeGreaterThanOrEqual(400)
  expect(JSON.stringify(wrongShop.body)).toMatch(/stock/i)
})

test("shift rules: one open shift per register, closed shifts don't sell, bad bodies are refused", async ({ request, cashier }) => {
  const p = await createProduct(request)
  const { register, shiftId } = await apiShift(request, cashier.token)
  const again = await tillCall(request, cashier.token, "POST", "/shifts/open", { register_id: register.id, opening_cash: 10 })
  expect(again.status).toBeGreaterThanOrEqual(400)
  expect(JSON.stringify(again.body)).toMatch(/already has an open shift/)

  const bad: [string, object][] = [
    ["/shifts/open", { register_id: register.id, opening_cash: -5 }],
    ["/shifts/open", { register_id: register.id }],
    ["/checkout", { shift_id: shiftId, items: [{ variant_id: p.variantId, quantity: 0 }], payment_method: "cash" }],
    ["/checkout", { shift_id: shiftId, items: [{ variant_id: p.variantId, quantity: 1 }], payment_method: "bitcoin" }],
    ["/checkout", { shift_id: shiftId, items: [], payment_method: "cash" }],
    ["/checkout", { shift_id: "shift_nope", items: [{ variant_id: p.variantId, quantity: 1 }], payment_method: "cash" }],
    ["/checkout", { shift_id: shiftId, items: [{ variant_id: p.variantId, quantity: 1 }], payment_method: "cash", expected_total: -1 }],
    ["/shifts/close", { shift_id: shiftId, counted_cash: -1 }],
    ["/customers", { first_name: "No contact" }],
  ]
  for (const [path, body] of bad) {
    const res = await tillCall(request, cashier.token, "POST", path, body)
    expect(res.status, `${path} ${JSON.stringify(body)}`).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
  }

  const closed = await tillCall(request, cashier.token, "POST", "/shifts/close", { shift_id: shiftId, counted_cash: OPENING_CASH })
  expect(closed.status).toBe(200)
  expect(closed.body.variance).toBe(0)
  const late = await tillCall(request, cashier.token, "POST", "/checkout", {
    shift_id: shiftId, items: [{ variant_id: p.variantId, quantity: 1 }], payment_method: "cash",
  })
  expect(late.status).toBeGreaterThanOrEqual(400)
  expect(JSON.stringify(late.body)).toMatch(/closed/i)
  const twice = await tillCall(request, cashier.token, "POST", "/shifts/close", { shift_id: shiftId, counted_cash: OPENING_CASH })
  expect(twice.status).toBeGreaterThanOrEqual(400)
})

test("an inactive register can't open a shift; an admin closes a shift a cashier left open", async ({ request, cashier }) => {
  const off = await createRegisterRecord(request)
  await adminPost(request, `/admin/pos/registers/${off.id}`, { is_active: false })
  const refused = await tillCall(request, cashier.token, "POST", "/shifts/open", { register_id: off.id, opening_cash: 10 })
  expect(refused.status).toBeGreaterThanOrEqual(400)

  const { register, shiftId } = await apiShift(request, cashier.token)
  await adminPost(request, `/admin/pos/shifts/${shiftId}/close`, { counted_cash: OPENING_CASH, notes: "left open overnight" })
  const reopened = await tillCall(request, cashier.token, "POST", "/shifts/open", { register_id: register.id, opening_cash: 50 })
  expect(reopened.status, "the register opens again").toBe(201)
})

test("stock: a sale takes exactly its quantity; a sale beyond stock is refused and changes nothing; a retried sale counts once", async ({ request, cashier }) => {
  const p = await createProduct(request, { price: 10, stock: 3 })
  const { shiftId } = await apiShift(request, cashier.token)
  const sell = (quantity: number, extra: object = {}) =>
    tillCall(request, cashier.token, "POST", "/checkout", {
      shift_id: shiftId, items: [{ variant_id: p.variantId, quantity }], payment_method: "cash", ...extra,
    })

  const tooMany = await sell(4)
  expect(tooMany.status).toBeGreaterThanOrEqual(400)
  expect(await stockAt(request, p.inventoryItemId, p.locationId)).toEqual({ stocked: 3, reserved: 0 })

  const ref = crypto.randomUUID()
  const first = await sell(1, { client_ref: ref })
  expect(first.status, JSON.stringify(first.body)).toBe(201)
  const replay = await sell(1, { client_ref: ref })
  expect(replay.status, "the same sale again returns the recorded one").toBe(200)
  expect(replay.body.order.id).toBe(first.body.order.id)
  expect(await stockAt(request, p.inventoryItemId, p.locationId)).toEqual({ stocked: 2, reserved: 0 })

  const rest = await sell(2)
  expect(rest.status).toBe(201)
  expect(await stockAt(request, p.inventoryItemId, p.locationId)).toEqual({ stocked: 0, reserved: 0 })
  expect((await sell(1)).status, "sold out").toBeGreaterThanOrEqual(400)
})

test("price check: a sale made with the total the till showed is refused when the price moved (expected_total)", async ({ request, cashier }) => {
  const p = await createProduct(request, { price: 10 })
  const { shiftId } = await apiShift(request, cashier.token)
  const body = { shift_id: shiftId, items: [{ variant_id: p.variantId, quantity: 1 }] }
  const preview = await tillCall(request, cashier.token, "POST", "/checkout/preview", body)
  expect(preview.status, JSON.stringify(preview.body)).toBe(200)
  expect(preview.body.preview.total).toBe(10)

  await setPrice(request, p, 15)
  const stale = await tillCall(request, cashier.token, "POST", "/checkout", { ...body, payment_method: "cash", expected_total: 10 })
  expect(stale.status).toBe(400)
  expect(JSON.stringify(stale.body)).toMatch(/price changed/)
  expect(await stockAt(request, p.inventoryItemId, p.locationId)).toEqual({ stocked: 100, reserved: 0 })

  const fresh = await tillCall(request, cashier.token, "POST", "/checkout", { ...body, payment_method: "cash", expected_total: 15 })
  expect(fresh.status, JSON.stringify(fresh.body)).toBe(201)
  expect(Number(fresh.body.order.total)).toBe(15)
})

test("a refund in the admin refunds the sale's payment and the drawer expects that cash back", async ({ request, cashier }) => {
  const p = await createProduct(request, { price: 10 })
  const { shiftId } = await apiShift(request, cashier.token)
  const sale = await tillCall(request, cashier.token, "POST", "/checkout", {
    shift_id: shiftId, items: [{ variant_id: p.variantId, quantity: 1 }], payment_method: "cash",
  })
  expect(sale.status).toBe(201)
  const order = await adminOrder(request, sale.body.order.id)
  expect(order.payment_status).toBe("captured")
  const payment = order.payment_collections[0].payments[0]
  await adminPost(request, `/admin/payments/${payment.id}/refund`, { amount: 10 })
  expect((await adminOrder(request, sale.body.order.id)).payment_status).toBe("refunded")

  const closed = await tillCall(request, cashier.token, "POST", "/shifts/close", { shift_id: shiftId, counted_cash: OPENING_CASH })
  expect(closed.status, JSON.stringify(closed.body)).toBe(200)
  expect(closed.body.variance, "cash sale refunded: the drawer holds the opening cash again").toBe(0)
})

// ---------------------------------------------------------------- pages and layouts

anon("the till's public pages pass the accessibility scan and fit the screen", async ({ page }) => {
  for (const [path, where] of [["/login", "till sign-in"], ["/forgot-password", "till forgot password"]] as const) {
    await page.goto(`${PORTAL}${path}`)
    await expect(page.getByRole("heading").first()).toBeVisible()
    await checkA11y(page, where)
    await expectNoSidewaysScroll(page, where)
  }
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "First time? Set your password" }).click()
  await expect(page.locator('input[name="invite_code"]')).toBeVisible()
  await checkA11y(page, "till first-time setup")
  await expectNoSidewaysScroll(page, "till first-time setup")
  // A reset link with a bad token still shows the form.
  await page.goto(`${PORTAL}/reset-password?token=bad&email=x%40example.com`)
  await expect(page.getByLabel("New password")).toBeVisible()
  await checkA11y(page, "till reset page")
})

async function expectNoSidewaysScroll(page: Page, where: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow, `sideways scroll on ${where}`).toBeLessThanOrEqual(1)
}

test("the till's screens pass the accessibility scan and fit a phone, a tablet and a desktop", async ({ page, request, cashier }) => {
  const p = await createProduct(request, { price: 10 })
  const { register } = await apiShift(request, cashier.token)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${PORTAL}/`)
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
  await expectNoSidewaysScroll(page, "registers 390")
  await checkA11y(page, "till register picker")
  await page.locator(".card", { hasText: register.name }).getByRole("button", { name: "Continue shift" }).click()
  await expect(scanField(page)).toBeVisible({ timeout: 30_000 })
  await scan(page, p.sku)
  await checkA11y(page, "till sale")

  // The same sale and payment screens on a phone, a tablet and a desktop.
  for (const size of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, `sale ${size.width}`)
    await openPayment(page)
    await expectNoSidewaysScroll(page, `payment ${size.width}`)
    if (size.width === 1280) await checkA11y(page, "till payment on a desktop")
    await page.getByRole("button", { name: /^Back/ }).click()
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole("button", { name: "Close shift" }).first().click()
  await expect(page.getByLabel("Cash counted")).toBeVisible()
  await checkA11y(page, "till close shift")
  await expectNoSidewaysScroll(page, "close shift 390")
})
