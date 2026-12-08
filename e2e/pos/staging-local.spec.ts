import { expect, test, type APIRequestContext, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import {
  API, CAPTCHA_HEADERS, PASSWORD, PK, testIp, adminGet, adminPost, customerToken, placePayLaterOrder, storeHeaders,
  uniqueEmail, verifiedCustomer,
} from "../lib/ecommerce"
import { PORTAL, acceptInvite } from "../lib/portal"
import { OPENING_CASH, createRegisterRecord } from "../lib/pos"
import { apiCashier, apiShift, createProduct, tillCall } from "../lib/pos-api"
import { MAILPIT, PAYWAY, onlyStagingLocal, signInAdmin, waitForMail } from "../lib/staging-local"
import { addTShirt, fillCambodianAddress } from "../lib/shop"

// What only a copy of the Dokploy staging can show (docs/STAGING_LOCAL.md,
// scripts/staging-local.sh pos e2e): HTTPS, headers and cookies, the cashier's reset
// email in Mailpit (a Resend stand-in), order and refund notices, the online shop's
// ABA PayWay through its stand-in, and the runbook's own checks (pos/DOKPLOY_STAGING.md
// Steps 6 to 8). The till's flows that need none of that are in till-flows.spec.ts.
test.beforeEach(() => onlyStagingLocal())

const TILL = PORTAL
const SHOP = process.env.STOREFRONT_URL ?? "https://shop.pos.localhost"
const TELEGRAM = process.env.TELEGRAM_STUB ?? "https://api.telegram.org"
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
const linkIn = (html: string, part: string) =>
  new RegExp(`href="([^"]*${part}[^"]*)"`).exec(html)?.[1]?.replace(/&amp;/g, "&")

async function telegramMessages(request: APIRequestContext) {
  return ((await (await request.get(`${TELEGRAM}/__telegram/messages`)).json()) as { messages: { bot: string; chat_id: string; text: string }[] }).messages
}
async function waitTelegram(request: APIRequestContext, pred: (m: { bot: string; text: string; chat_id: string }) => boolean, seconds = 40) {
  for (let i = 0; i < seconds * 2; i++) {
    const hit = (await telegramMessages(request)).find(pred)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error("no matching Telegram message in the stand-in")
}
// ---- the cashier's reset email (Mailpit) -------------------------------------------
test("forgot password: the email links to the till, the link works once; an unknown address gets the same answer and no mail", async ({ page, request }) => {
  const c = await apiCashier(request)
  await page.goto(`${TILL}/forgot-password`)
  await page.locator('input[name="email"]').fill(c.email.toUpperCase())
  await page.getByRole("button", { name: "Email me a link" }).click()
  await expect(page.getByRole("status")).toContainText("we emailed a link")

  const mail = await waitForMail(request, c.email)
  const link = linkIn(mail.html, "reset-password")
  expect(link, "a reset link in the mail").toBeTruthy()
  expect(new URL(link!).origin, "POS_APP_URL points the link at the till").toBe(new URL(TILL).origin)

  const fresh = "staging-new-password-1"
  await page.goto(link!)
  await page.getByLabel("New password").fill(fresh)
  await page.getByLabel("Type it again").fill(fresh)
  await page.getByRole("button", { name: "Save password" }).click()
  await expect(page.getByText("Your password is changed")).toBeVisible()
  await page.getByRole("link", { name: "Sign in" }).click()
  await page.locator('input[name="email"]').fill(c.email)
  await page.locator('input[name="password"]').fill(fresh)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })

  await page.context().clearCookies()
  await page.goto(link!)
  await page.getByLabel("New password").fill("staging-third-password-2")
  await page.getByLabel("Type it again").fill("staging-third-password-2")
  await page.getByRole("button", { name: "Save password" }).click()
  await expect(page.locator('p[role="alert"]')).toContainText(/invalid or has expired/)

  // An address that has no account: the same words, and nothing is mailed.
  const stranger = uniqueEmail("nobody")
  await page.goto(`${TILL}/forgot-password`)
  await page.locator('input[name="email"]').fill(stranger)
  await page.getByRole("button", { name: "Email me a link" }).click()
  await expect(page.getByRole("status")).toContainText("we emailed a link")
  await new Promise((r) => setTimeout(r, 3000))
  const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${stranger}`)}`)
  expect(((await res.json()) as { messages: unknown[] }).messages ?? []).toHaveLength(0)
})

// ---- order and refund notices from a till sale --------------------------------------
test("a till sale with a customer email mails the order; a refund mails the refund and alerts the staff group", async ({ request }) => {
  const p = await createProduct(request, { price: 10 })
  const cashier = await apiCashier(request)
  const { shiftId } = await apiShift(request, cashier.token)
  const email = `till-buyer-${unique()}@example.com`
  const sale = await tillCall(request, cashier.token, "POST", "/checkout", {
    shift_id: shiftId, items: [{ variant_id: p.variantId, quantity: 1 }], payment_method: "card", email,
  })
  expect(sale.status, JSON.stringify(sale.body)).toBe(201)
  const mail = await waitForMail(request, email)
  expect(mail.subject).toMatch(/order/i)
  expect(mail.html).toContain(p.title)
  await waitTelegram(request, (m) => m.bot === "staff" && m.text.includes(p.title) || (m.bot === "staff" && /order/i.test(m.text)))

  const { order } = await adminGet(request, `/admin/orders/${sale.body.order.id}?fields=id,*payment_collections.payments`)
  await adminPost(request, `/admin/payments/${order.payment_collections[0].payments[0].id}/refund`, { amount: 10 })
  const deadline = Date.now() + 45_000
  let refundMail = ""
  while (Date.now() < deadline && !refundMail) {
    const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email} subject:Refund`)}`)
    refundMail = ((await res.json()) as { messages: { Subject: string }[] }).messages?.[0]?.Subject ?? ""
    if (!refundMail) await new Promise((r) => setTimeout(r, 1000))
  }
  expect(refundMail).toMatch(/Refund for order/)
  await waitTelegram(request, (m) => m.bot === "staff" && /refund/i.test(m.text))
})

// ---- the online shop: ABA PayWay through the stand-in ---------------------------------
async function toPayWay(page: Page, email = `payway-${unique()}@example.com`) {
  await addTShirt(page)
  await page.goto("/kh/cart")
  await page.getByTestId("checkout-button").click()
  await fillCambodianAddress(page, email)
  await page.getByTestId("submit-address-button").click()
  const options = page.getByTestId("delivery-option-radio")
  await expect(options.filter({ hasText: "Phnom Penh Delivery" })).toBeVisible()
  // The till's hidden shipping option is never offered online (runbook Step 8).
  await expect(options.filter({ hasText: /In store/i })).toHaveCount(0)
  await options.filter({ hasText: "Phnom Penh Delivery" }).click()
  await page.getByTestId("submit-delivery-option-button").click()
  await page.getByText(/ABA PayWay/).first().click()
  await page.getByTestId("submit-payment-button").click()
  await page.getByTestId("submit-order-button").click()
  await expect(page).toHaveURL(/payway\.pos\.localhost/, { timeout: 30_000 })
  return email
}

test("shop PayWay: approve returns to the shop and the order is paid", async ({ page, request }) => {
  await toPayWay(page)
  await expect(page.getByTestId("amount")).toBeVisible()
  await page.getByRole("button", { name: "Approve payment" }).click()
  await expect(page).toHaveURL(/\/order\/[^/]+\/confirmed/, { timeout: 90_000 })
  await expect(page.getByTestId("order-complete-container")).toBeVisible()
  const orderId = /\/order\/([^/]+)\/confirmed/.exec(page.url())![1]
  const { order } = await adminGet(request, `/admin/orders/${orderId}?fields=id,status,payment_status`)
  expect(order.payment_status).toBe("captured")
  expect(PAYWAY).toContain("payway.pos.localhost")
})

test("shop PayWay: declining sends the buyer back with no order and no mail", async ({ page, request }) => {
  const email = await toPayWay(page)
  await page.getByRole("button", { name: "Decline payment" }).click()
  await expect(page).toHaveURL(/\/kh\/checkout/, { timeout: 30_000 })
  const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
  expect(((await res.json()) as { messages: unknown[] }).messages ?? []).toHaveLength(0)
})

test("the shop's order page offers the Telegram bot in readable colours (F-252), and the order is mailed", async ({ page, request }) => {
  const email = `shop-order-${unique()}@example.com`
  await placePayLaterOrder(page, email)
  await expect(page.getByTestId("telegram-updates-button")).toBeVisible()
  await checkA11y(page, "order confirmation with the Telegram button")
  const mail = await waitForMail(request, email)
  expect(mail.html).toContain("Thank you for your order")
  await waitTelegram(request, (m) => m.bot === "staff" && /order/i.test(m.text))
})

// ---- security over HTTPS ----------------------------------------------------------------
test("the till sends its headers, no x-powered-by, a health answer, a manifest; http goes to https", async ({ request }) => {
  const login = await request.get(`${TILL}/login`, { maxRedirects: 0 })
  const h = login.headers()
  expect(login.status()).toBe(200)
  expect(h["x-frame-options"]).toBe("DENY")
  expect(h["x-content-type-options"]).toBe("nosniff")
  expect(h["referrer-policy"]).toBe("same-origin")
  expect(h["permissions-policy"]).toContain("camera=(self)")
  expect(h["x-powered-by"]).toBeUndefined()

  const health = await request.get(`${TILL}/api/health`)
  expect(health.status()).toBe(200)
  expect(await health.json()).toEqual({ status: "ok" })
  const manifest = await request.get(`${TILL}/manifest.webmanifest`)
  expect(manifest.status()).toBe(200)
  expect((await manifest.json()).name).toBeTruthy()

  const http = await request.get(TILL.replace("https://", "http://") + "/login", { maxRedirects: 0 })
  expect([301, 302, 307, 308]).toContain(http.status())
  expect(http.headers()["location"]).toMatch(/^https:\/\//)

  // No session: the till's pages go to sign-in, its API answers 401 (no token ever reaches the browser).
  const home = await request.get(`${TILL}/`, { maxRedirects: 0 })
  expect([302, 307]).toContain(home.status())
  expect(home.headers()["location"]).toContain("/login")
  expect((await request.get(`${TILL}/api/pos/registers`)).status()).toBe(401)
})

test("the till's session cookie is sealed, Secure, HttpOnly and SameSite=Strict; the token never reaches page script", async ({ page, request }) => {
  const c = await apiCashier(request)
  await page.goto(`${TILL}/login`)
  await page.locator('input[name="email"]').fill(c.email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
  const cookie = (await page.context().cookies()).find((x) => x.name === "pos_session")
  expect(cookie, "the session cookie").toBeTruthy()
  expect(cookie!.secure).toBe(true)
  expect(cookie!.httpOnly).toBe(true)
  expect(cookie!.sameSite).toBe("Strict")
  expect(cookie!.value, "the backend token is not stored as it is").not.toBe(c.token)
  expect(cookie!.value).not.toContain(c.token)
  expect(await page.evaluate(() => document.cookie)).not.toContain("pos_session")
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
  expect(stored).not.toContain(c.token)
})

test("CORS on /pos: the till's origin is accepted with credentials, a foreign origin is refused; the shop's CORS is its own", async ({ request }) => {
  const ask = (path: string, origin: string, method: string, headers: string) =>
    request.fetch(`${API}${path}`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": method, "access-control-request-headers": headers },
    })
  const pos = (origin: string) => ask("/pos/checkout", origin, "POST", "authorization,content-type")
  const store = (origin: string) => ask("/store/regions", origin, "GET", "x-publishable-api-key")
  const ok = (await pos(TILL)).headers()
  expect(ok["access-control-allow-origin"]).toBe(TILL)
  expect(ok["access-control-allow-credentials"]).toBe("true")
  expect((await pos("https://evil.example")).headers()["access-control-allow-origin"]).toBeUndefined()
  // The shop's origin is not a till, and the till's origin is not a shop.
  expect((await pos(SHOP)).headers()["access-control-allow-origin"]).toBeUndefined()
  expect((await store(SHOP)).headers()["access-control-allow-origin"]).toBe(SHOP)
  expect((await store(TILL)).headers()["access-control-allow-origin"]).toBeUndefined()
})

test("/admin/* answers 401 without a sign-in; a customer's token is no till token and a cashier's is no shop token", async ({ request }) => {
  for (const path of ["/admin/orders", "/admin/products", "/admin/pos/cashiers", "/admin/pos/registers", "/admin/pos/shifts", "/admin/users/me"]) {
    expect((await request.get(`${API}${path}`)).status(), path).toBe(401)
  }
  expect((await request.get(`${API}/store/products`)).status(), "the store API needs the publishable key").toBe(400)
  const customer = await verifiedCustomer(request)
  const asCustomer = await customerToken(request, customer)
  expect((await tillCall(request, asCustomer, "GET", "/cashiers/me")).status).toBe(401)
  expect((await tillCall(request, asCustomer, "GET", "/registers")).status).toBe(401)
  const cashier = await apiCashier(request)
  const me = await request.get(`${API}/store/customers/me`, { headers: storeHeaders(cashier.token) })
  expect([401, 403]).toContain(me.status())
  expect((await request.get(`${API}/admin/orders`, { headers: { authorization: `Bearer ${cashier.token}` } })).status()).toBe(401)
  void PK
})

test("a cashier's sign-in locks after repeated wrong passwords, even for the right one; the per-address limit holds", async ({ request }) => {
  const c = await apiCashier(request)
  let last = 0
  for (let i = 0; i < 12; i++) {
    const res = await request.post(`${API}/auth/cashier/emailpass`, {
      data: { email: c.email, password: `wrong-${i}` },
      headers: { "x-test-ip": `198.51.100.${(Date.now() + i) % 250}` },
    })
    last = res.status()
  }
  expect(last, "locked after the wrong tries").toBe(429)
  const right = await request.post(`${API}/auth/cashier/emailpass`, { data: { email: c.email, password: PASSWORD }, headers: { "x-test-ip": "198.51.100.77" } })
  expect(right.status(), "the lock holds for the right password too").toBe(429)

  // One address asking for many different accounts is slowed down.
  const ip = `203.0.113.${Math.floor(Math.random() * 250)}`
  let limited = 0
  for (let i = 0; i < 25; i++) {
    const res = await request.post(`${API}/auth/cashier/emailpass`, { data: { email: uniqueEmail("flood"), password: "x" }, headers: { "x-test-ip": ip } })
    if (res.status() === 429) limited++
  }
  expect(limited, "the per-address limit answers 429").toBeGreaterThan(0)
})

// ---- the runbook's own checks (Steps 6 to 8) -----------------------------------------------
test("the runbook's Step 8 checks pass: health, admin, shop, till, and the till takes stock from the shop only", async ({ request, page }) => {
  expect((await request.get(`${API}/health`)).status()).toBe(200)
  expect((await request.get(`${API}/app/`)).status()).toBe(200)
  expect((await request.get(`${SHOP}/kh`)).status()).toBe(200)
  expect((await request.get(`${TILL}/login`)).status()).toBe(200)
  const { count } = await (await request.get(`${API}/store/products?fields=handle&limit=1`, { headers: storeHeaders() })).json()
  expect(count, "the key sees products (F-017)").toBeGreaterThan(0)
  await page.goto("/kh")
  await expect(page).toHaveTitle(/Staging Local Shop/)

  // Step 8: 2 sold at the till come off the shop's count in /store/products.
  const regions = await (await request.get(`${API}/store/regions`, { headers: storeHeaders() })).json()
  const region = regions.regions.find((r: { countries?: { iso_2: string }[] }) => r.countries?.some((x) => x.iso_2 === "kh"))
  const quantity = async () => {
    const { products } = await (
      await request.get(`${API}/store/products?handle=t-shirt&region_id=${region.id}&fields=*variants,+variants.inventory_quantity`, { headers: storeHeaders() })
    ).json()
    return products[0].variants.find((v: { sku: string }) => v.sku === "SHIRT-L-BLACK").inventory_quantity as number
  }
  const before = await quantity()
  const cashier = await apiCashier(request)
  const register = await createRegisterRecord(request)
  const opened = await tillCall(request, cashier.token, "POST", "/shifts/open", { register_id: register.id, opening_cash: OPENING_CASH })
  expect(opened.status).toBe(201)
  const look = await tillCall(request, cashier.token, "GET", `/products/lookup?code=SHIRT-L-BLACK&shift_id=${opened.body.shift.id}`)
  expect(look.body.variants).toHaveLength(1)
  const sale = await tillCall(request, cashier.token, "POST", "/checkout", {
    shift_id: opened.body.shift.id, items: [{ variant_id: look.body.variants[0].id, quantity: 2 }], payment_method: "cash",
  })
  expect(sale.status, JSON.stringify(sale.body)).toBe(201)
  // The shop's count follows (the Store API's product answer is cached for a short time).
  await expect.poll(quantity, { timeout: 60_000, intervals: [1000, 2000, 5000] }).toBe(before - 2)
})

test("the admin's Registers, Cashiers and Shift report pages do the runbook's Step 7 (register, invite code, shift row)", async ({ page, request }) => {
  await signInAdmin(page)
  const regName = `Front till ${unique()}`
  await page.goto(`${API}/app/pos-registers`)
  await expect(page.getByRole("heading", { name: "Registers" }).first()).toBeVisible()
  await page.locator("#register-name").fill(regName)
  await page.locator("#register-code").fill(`PP-${unique()}`.toUpperCase())
  const choose = page.getByRole("combobox").filter({ hasText: "Choose" })
  await choose.first().click()
  await page.getByRole("option", { name: "Phnom Penh" }).click()
  await page.getByRole("combobox").filter({ hasText: "Choose" }).first().click()
  await page.getByRole("option", { name: "Default Sales Channel" }).click()
  await page.getByRole("button", { name: "Add register" }).click()
  await expect(page.getByText(`Register ${regName} added`)).toBeVisible()
  await expect(page.getByRole("row", { name: new RegExp(regName) })).toContainText("Active")

  const cashierEmail = uniqueEmail("admincash")
  await page.goto(`${API}/app/pos-cashiers`)
  await page.locator("#cashier-name").fill("Test Cashier")
  await page.locator("#cashier-email").fill(cashierEmail)
  await page.getByRole("button", { name: "Invite" }).click()
  await expect(page.getByText(/Invite code: [A-Z0-9]{5}-[A-Z0-9]{5}/)).toBeVisible()
  const toast = await page.getByText(/Invite code: [A-Z0-9]{5}-[A-Z0-9]{5}/).textContent()
  const code = /Invite code: ([A-Z0-9]{5}-[A-Z0-9]{5})/.exec(toast ?? "")![1]

  // The code works at the till (Step 7.C), a sale and a shift close follow, and the report shows the row.
  const till = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true, extraHTTPHeaders: { "x-test-ip": `10.8.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}` } })
  const tp = await till.newPage()
  await tp.goto(`${TILL}/login`)
  await tp.getByRole("button", { name: "First time? Set your password" }).click()
  await acceptInvite(tp, cashierEmail, code)
  await expect(tp.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
  const card = tp.locator(".card", { hasText: regName })
  await card.getByRole("button", { name: "Open shift" }).click()
  await card.getByLabel("Cash in the drawer now").fill("20")
  await card.getByRole("button", { name: "Open shift" }).click()
  await expect(tp.getByRole("textbox", { name: "Barcode or SKU" })).toBeVisible({ timeout: 30_000 })
  await tp.getByRole("button", { name: "Close shift" }).first().click()
  await tp.getByLabel("Cash counted").fill("20")
  await tp.getByRole("button", { name: "Close shift" }).last().click()
  await tp.getByRole("button", { name: "Confirm close" }).click()
  await expect(tp.getByRole("heading", { name: "Shift closed" })).toBeVisible({ timeout: 30_000 })
  await till.close()

  await page.goto(`${API}/app/pos-shifts`)
  await expect(page.getByRole("heading", { name: "Shift report" })).toBeVisible()
  const row = page.getByRole("row").filter({ hasText: regName })
  await expect(row.first()).toBeVisible({ timeout: 30_000 })
  await expect(row.first()).toContainText("0.00")
  void request
})

test("the admin can read a cashier's invite code again until it is spent, then it is hidden", async ({ request }) => {
  const email = uniqueEmail("codeagain")
  const { invite_code } = await adminPost(request, "/admin/pos/cashiers", { name: "Code Again", email })
  expect(invite_code).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/)
  const find = async () => (await adminGet(request, "/admin/pos/cashiers")).cashiers.find((x: { email: string }) => x.email === email)
  const before = await find()
  expect(before.invite_code).toBe(invite_code)
  expect(before.password_set).toBe(false)

  const reg = await request.post(`${API}/auth/cashier/emailpass/register`, { data: { email, password: PASSWORD } })
  const accept = await request.post(`${API}/pos/cashiers/accept`, {
    data: { invite_code }, headers: { authorization: `Bearer ${(await reg.json()).token}` },
  })
  expect(accept.ok()).toBeTruthy()
  const after = await find()
  expect(after.password_set).toBe(true)
  expect(after.invite_code, "a spent code is no longer sent").toBeNull()
})
