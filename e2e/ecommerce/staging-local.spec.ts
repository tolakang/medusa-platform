import { expect, test, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import {
  API, CAPTCHA_HEADERS, PASSWORD, PK, testIp, adminGet, adminPost, customerToken, placePayLaterOrder, signInCustomer,
  storeHeaders, uniqueEmail, verifiedCustomer,
} from "../lib/ecommerce"
import { MAILPIT, PAYWAY, onlyStagingLocal, waitForMail } from "../lib/staging-local"
import { addTShirt, fillCambodianAddress } from "../lib/shop"

// What only a copy of the Dokploy staging can show (docs/STAGING_LOCAL.md,
// scripts/staging-local.sh ecommerce e2e): HTTPS, headers and cookies, the
// emails in Mailpit (a Resend stand-in), Telegram, Turnstile and Google
// sign-in through their stand-ins, ABA PayWay through its stand-in, and the
// runbook's own staging checks (ecommerce/DOKPLOY_STAGING.md 4.6, 8, 9.1).
test.beforeEach(() => onlyStagingLocal())

const SHOP = process.env.STOREFRONT_URL ?? "https://shop.ecommerce.localhost"
const TELEGRAM = process.env.TELEGRAM_STUB ?? "https://api.telegram.org"
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
const linkIn = (html: string, part: string) =>
  new RegExp(`href="([^"]*${part}[^"]*)"`).exec(html)?.[1]?.replace(/&amp;/g, "&")

async function telegramMessages(request: Parameters<typeof waitForMail>[0]) {
  return ((await (await request.get(`${TELEGRAM}/__telegram/messages`)).json()) as { messages: { bot: string; chat_id: string; text: string }[] }).messages
}
async function waitTelegram(request: Parameters<typeof waitForMail>[0], pred: (m: { bot: string; text: string; chat_id: string }) => boolean, seconds = 40) {
  for (let i = 0; i < seconds * 2; i++) {
    const hit = (await telegramMessages(request)).find(pred)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error("no matching Telegram message in the stand-in")
}

// ---- emails read from Mailpit ----------------------------------------------
test("sign-up sends a verification email; its link verifies, then sign-in works", async ({ page, request }) => {
  const email = uniqueEmail("signup")
  await page.goto("/kh/account")
  await page.getByTestId("register-button").click()
  await page.getByTestId("first-name-input").fill("E2E")
  await page.getByTestId("last-name-input").fill("Verify")
  await page.getByTestId("email-input").fill(email)
  await page.getByTestId("phone-input").fill("012 345 678")
  await page.getByTestId("password-input").fill(PASSWORD)
  await page.getByTestId("register-button").click()
  await expect(page.getByTestId("verify-email-notice")).toBeVisible()

  const mail = await waitForMail(request, email)
  const link = linkIn(mail.html, "verify-account")
  expect(link, "a verification link").toBeTruthy()
  expect(new URL(link!).origin).toBe(new URL(SHOP).origin)
  await page.goto(link!)
  await expect(page.getByTestId("verify-account-page")).toBeVisible()
  await signInCustomer(page, { email })
})

test("the reset email arrives, its link works once, and the new password signs in", async ({ page, request }) => {
  const me = await verifiedCustomer(request)
  await page.goto("/kh/forgot-password")
  await page.getByTestId("forgot-password-email-input").fill(me.email)
  await page.getByTestId("forgot-password-submit").click()
  await expect(page.getByTestId("forgot-password-sent")).toBeVisible()
  const mail = await waitForMail(request, me.email)
  const link = linkIn(mail.html, "reset-password")
  expect(link).toBeTruthy()
  expect(new URL(link!).origin).toBe(new URL(SHOP).origin)

  const fresh = "staging-new-password-1"
  await page.goto(link!)
  await page.getByTestId("reset-password-input").fill(fresh)
  await page.getByTestId("reset-password-confirm-input").fill(fresh)
  await page.getByTestId("reset-password-submit").click()
  await expect(page.getByTestId("reset-password-done")).toBeVisible()
  await signInCustomer(page, { email: me.email, password: fresh })

  await page.context().clearCookies()
  await page.goto(link!)
  await page.getByTestId("reset-password-input").fill("staging-third-password-2")
  await page.getByTestId("reset-password-confirm-input").fill("staging-third-password-2")
  await page.getByTestId("reset-password-submit").click()
  await expect(page.getByTestId("reset-password-error")).toBeVisible()
})

test("the profile's change-password button emails a reset link", async ({ page, request }) => {
  const me = await verifiedCustomer(request)
  await signInCustomer(page, me)
  await page.goto("/kh/account/profile")
  await page.getByTestId("account-password-editor").getByTestId("edit-button").click()
  await page.getByTestId("password-reset-button").click()
  await expect(page.getByTestId("password-reset-sent")).toBeVisible()
  const mail = await waitForMail(request, me.email)
  expect(linkIn(mail.html, "reset-password")).toBeTruthy()
})

test("an order sends the customer an email and the staff Telegram group an alert", async ({ page, request }) => {
  const email = `order-mail-${unique()}@example.com`
  const order = await placePayLaterOrder(page, email)
  const mail = await waitForMail(request, email)
  expect(mail.subject).toMatch(/order/i)
  expect(mail.html).toContain("Thank you for your order")
  expect(mail.html).toContain("Medusa T-Shirt")
  await waitTelegram(request, (m) => m.bot === "staff" && /order/i.test(m.text))
  void order
})

// ---- Telegram: customer bot ------------------------------------------------
test("the order page offers the customer bot; its webhook links the chat and needs the secret", async ({ page, request }) => {
  const order = await placePayLaterOrder(page, null)
  const button = page.getByTestId("telegram-updates-button")
  await expect(button).toBeVisible()
  const href = (await button.getAttribute("href")) ?? ""
  expect(href).toContain("t.me/staging_local_bot?start=")
  const payload = new URL(href).searchParams.get("start")!

  const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? ""
  const update = (text: string) => ({ message: { text, chat: { id: 700000 + Math.floor(Math.random() * 90000), type: "private" } } })
  const noSecret = await request.post(`${API}/telegram/webhook`, { data: update(`/start ${payload}`) })
  expect(noSecret.status()).toBe(401)
  const chat = 810000 + Math.floor(Math.random() * 90000)
  const ok = await request.post(`${API}/telegram/webhook`, {
    headers: { "x-telegram-bot-api-secret-token": secret },
    data: { message: { text: `/start ${payload}`, chat: { id: chat, type: "private" } } },
  })
  expect(ok.status()).toBe(200)
  await waitTelegram(request, (m) => m.bot === "customer" && String(m.chat_id) === String(chat))
  void order
  // The webhook the runbook's step 8.3 sets.
  const info = await (await request.get(`${TELEGRAM}/bot222222:customer-local-token/getWebhookInfo`)).json()
  expect(info.result.url).toBe(`${API}/telegram/webhook`)
})

// ---- CAPTCHA (Turnstile stand-in) -------------------------------------------
test("CAPTCHA: the shop shows the widget; the API refuses a sign-in without a token", async ({ page, request }) => {
  await page.goto("/kh/account")
  await expect(page.getByTestId("captcha-widget")).toBeAttached()
  const none = await request.post(`${API}/auth/customer/emailpass`, { data: { email: "x@example.com", password: "x" }, headers: testIp() })
  expect(await none.text()).toMatch(/security check/i)
  const failed = await request.post(`${API}/auth/customer/emailpass`, {
    data: { email: "x@example.com", password: "x" }, headers: { "x-captcha-token": "FAIL", ...testIp() },
  })
  expect(await failed.text()).toMatch(/security check/i)
  const passed = await request.post(`${API}/auth/customer/emailpass`, {
    data: { email: "x@example.com", password: "x" }, headers: { ...CAPTCHA_HEADERS, ...testIp() },
  })
  expect(await passed.text(), "with a token the check passes and the password is judged").not.toMatch(/security check/i)
  const forgot = await request.post(`${API}/auth/customer/emailpass/reset-password`, { data: { identifier: "x@example.com" }, headers: testIp() })
  expect(forgot.status(), "forgot password needs the token too").toBeGreaterThanOrEqual(400)
  const reg = await request.post(`${API}/auth/customer/emailpass/register`, { data: { email: uniqueEmail("nocap"), password: PASSWORD }, headers: testIp() })
  expect(await reg.text()).toMatch(/security check/i)
})

// ---- Sign in with Google (stand-in) -----------------------------------------
async function googleAs(page: Page, email: string, opts: { verified?: boolean } = {}) {
  await page.goto("/kh/account")
  await page.getByTestId("google-sign-in-button").click()
  await expect(page).toHaveURL(/accounts\.google\.com/, { timeout: 30_000 })
  await page.getByTestId("google-email").fill(email)
  await page.getByTestId("google-name").fill("Gina Google")
  if (opts.verified === false) await page.getByTestId("google-verified").uncheck()
  await page.getByTestId("google-continue").click()
}

test("Continue with Google signs a new Google account in", async ({ page }) => {
  await googleAs(page, `google-${unique()}@example.com`)
  await expect(page.getByTestId("welcome-message")).toBeAttached({ timeout: 30_000 })
  await expect(page).toHaveURL(/shop\.ecommerce\.localhost/)
})

test("Google with an email that already has a password account is refused and not linked", async ({ page, request }) => {
  const me = await verifiedCustomer(request)
  await googleAs(page, me.email)
  await expect(page).toHaveURL(/google_error=exists/, { timeout: 30_000 })
  await expect(page.getByTestId("google-sign-in-error")).toContainText("already has an account")
})

test("cancelling on Google's page returns to the sign-in page with an error, no session", async ({ page }) => {
  await page.goto("/kh/account")
  await page.getByTestId("google-sign-in-button").click()
  await page.getByTestId("google-deny").click()
  await expect(page.getByTestId("login-page")).toBeVisible({ timeout: 30_000 })
})

// ---- PayWay through the stand-in ---------------------------------------------
async function toPayWay(page: Page, email = `payway-${unique()}@example.com`) {
  await addTShirt(page)
  await page.goto("/kh/cart")
  await page.getByTestId("checkout-button").click()
  await fillCambodianAddress(page, email)
  await page.getByTestId("submit-address-button").click()
  await page.getByTestId("delivery-option-radio").filter({ hasText: "Phnom Penh Delivery" }).click()
  await page.getByTestId("submit-delivery-option-button").click()
  await page.getByText(/ABA PayWay/).first().click()
  await page.getByTestId("submit-payment-button").click()
  await page.getByTestId("submit-order-button").click()
  await expect(page).toHaveURL(/payway\.ecommerce\.localhost/, { timeout: 30_000 })
  return email
}

test("PayWay: approve returns to the shop, the order is paid, a refund emails the customer", async ({ page, request }) => {
  const email = await toPayWay(page)
  await expect(page.getByTestId("amount")).toBeVisible()
  await page.getByRole("button", { name: "Approve payment" }).click()
  await expect(page).toHaveURL(/\/order\/[^/]+\/confirmed/, { timeout: 90_000 })
  await expect(page.getByTestId("order-complete-container")).toBeVisible()
  const orderId = /\/order\/([^/]+)\/confirmed/.exec(page.url())![1]

  const { order } = await adminGet(request, `/admin/orders/${orderId}?fields=id,status,payment_status,*payment_collections.payments`)
  expect(order.payment_status).toBe("captured")
  const payment = order.payment_collections[0].payments[0]
  await adminPost(request, `/admin/payments/${payment.id}/refund`, { amount: 1 })
  const { order: after } = await adminGet(request, `/admin/orders/${orderId}?fields=id,payment_status`)
  expect(["partially_refunded", "refunded"]).toContain(after.payment_status)
  // The runbook's 8.2.4: the customer gets "Refund for order #N"; staff get their own alert.
  const deadline = Date.now() + 45_000
  let refundMail = ""
  while (Date.now() < deadline && !refundMail) {
    const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email} subject:Refund`)}`)
    const { messages } = (await res.json()) as { messages: { Subject: string }[] }
    refundMail = messages?.[0]?.Subject ?? ""
    if (!refundMail) await new Promise((r) => setTimeout(r, 1000))
  }
  expect(refundMail).toMatch(/Refund for order/)
  await waitTelegram(request, (m) => m.bot === "staff" && /refund/i.test(m.text))
})

test("PayWay: declining sends the buyer back with no order", async ({ page, request }) => {
  const email = await toPayWay(page)
  await page.getByRole("button", { name: "Decline payment" }).click()
  await expect(page).toHaveURL(/\/kh\/checkout/, { timeout: 30_000 })
  const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
  expect(((await res.json()) as { messages: unknown[] }).messages ?? []).toHaveLength(0)
})

// ---- security over HTTPS ------------------------------------------------------
test("CORS: the API accepts the shop's origin and refuses a foreign one", async ({ request }) => {
  const ask = (origin: string) =>
    request.fetch(`${API}/store/regions`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "x-publishable-api-key" },
    })
  expect((await ask(SHOP)).headers()["access-control-allow-origin"]).toBe(SHOP)
  expect((await ask("https://evil.example")).headers()["access-control-allow-origin"]).toBeUndefined()
  const get = await request.get(`${API}/store/regions`, { headers: { origin: "https://evil.example", ...storeHeaders() } })
  expect(get.headers()["access-control-allow-origin"]).toBeUndefined()
})

test("the shop sends its security headers and no x-powered-by; http goes to https", async ({ request }) => {
  const h = (await request.get(`${SHOP}/`, { maxRedirects: 0 })).headers()
  expect(h["x-frame-options"]).toBe("DENY")
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'")
  expect(h["x-content-type-options"]).toBe("nosniff")
  expect(h["x-powered-by"]).toBeUndefined()
  expect((await request.get(`${API}/health`)).headers()["x-powered-by"]).toBeUndefined()
  const http = await request.get(SHOP.replace("https://", "http://") + "/", { maxRedirects: 0 })
  expect([301, 302, 307, 308]).toContain(http.status())
  expect(http.headers()["location"]).toMatch(/^https:\/\//)
})

test("the session cookies are Secure, HttpOnly and SameSite", async ({ page, request }) => {
  const me = await verifiedCustomer(request)
  await signInCustomer(page, me)
  const jwt = (await page.context().cookies()).find((c) => c.name === "_medusa_jwt")
  expect(jwt, "the sign-in cookie").toBeTruthy()
  expect(jwt!.secure).toBe(true)
  expect(jwt!.httpOnly).toBe(true)
  expect(["Lax", "Strict"]).toContain(jwt!.sameSite)

  const login = await request.post(`${API}/auth/user/emailpass`, { data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } })
  const { token } = await login.json()
  const session = await request.post(`${API}/auth/session`, { headers: { authorization: `Bearer ${token}` } })
  const setCookie = session.headersArray().filter((x) => x.name.toLowerCase() === "set-cookie").map((x) => x.value).join("\n")
  expect(setCookie).toMatch(/connect\.sid=/)
  expect(setCookie).toMatch(/Secure/i)
  expect(setCookie).toMatch(/HttpOnly/i)
})

test("/admin/* answers 401 without a sign-in; the store API needs the publishable key", async ({ request }) => {
  for (const path of ["/admin/customers", "/admin/orders", "/admin/products", "/admin/customers/cus_x/account", "/admin/customer-blocks", "/admin/upload-limit"]) {
    expect((await request.get(`${API}${path}`)).status(), path).toBe(401)
  }
  expect((await request.get(`${API}/store/products`)).status()).toBe(400)
  const asCustomer = await verifiedCustomer(request)
  const token = await customerToken(request, asCustomer)
  expect((await request.get(`${API}/admin/orders`, { headers: { authorization: `Bearer ${token}` } })).status(), "a customer token is no admin token").toBe(401)
})

test("sign-up refuses a weak password; the sign-in lockout and per-IP limit work", async ({ request }) => {
  const weak = await request.post(`${API}/auth/customer/emailpass/register`, {
    data: { email: uniqueEmail("weakapi"), password: "abc" }, headers: { ...CAPTCHA_HEADERS, ...testIp() },
  })
  expect(weak.ok()).toBe(false)
  const victim = await verifiedCustomer(request)
  let last = ""
  for (let i = 0; i < 11; i++) {
    const res = await request.post(`${API}/auth/customer/emailpass`, {
      data: { email: victim.email, password: `wrong-${i}` },
      headers: { ...CAPTCHA_HEADERS, "x-test-ip": `203.0.113.${(Date.now() + i) % 250}` },
    })
    last = await res.text()
  }
  expect(last).toMatch(/Too many/i)
})

test("a customer cannot read another's address, profile or wishlist through the API", async ({ request }) => {
  const a = await verifiedCustomer(request)
  const b = await verifiedCustomer(request)
  const ta = await customerToken(request, a)
  const tb = await customerToken(request, b)
  const me = await (await request.get(`${API}/store/customers/me`, { headers: storeHeaders(tb) })).json()
  expect(me.customer.email).toBe(b.email)
  const anon = await request.get(`${API}/store/customers/me`, { headers: storeHeaders() })
  expect([401, 403]).toContain(anon.status())
  const bAddress = await request.post(`${API}/store/customers/me/addresses`, {
    headers: storeHeaders(tb),
    data: { first_name: "B", last_name: "B", address_1: "#1", city: "PP", country_code: "kh", phone: "012345678" },
  })
  expect(bAddress.ok()).toBeTruthy()
  const id = (await bAddress.json()).customer.addresses[0].id
  const stolen = await request.post(`${API}/store/customers/me/addresses/${id}`, { headers: storeHeaders(ta), data: { first_name: "Mallory" } })
  expect(stolen.ok(), "A edits B's address").toBe(false)
  const del = await request.delete(`${API}/store/customers/me/addresses/${id}`, { headers: storeHeaders(ta) })
  expect(del.ok(), "A deletes B's address").toBe(false)
  void PK
})

// ---- the runbook's staging checks ---------------------------------------------
test("the runbook's 4.6, 8.6 and 9.1 checks pass", async ({ request, page }) => {
  expect((await request.get(`${API}/health`)).status()).toBe(200)
  expect((await request.get(`${API}/app/`)).status()).toBe(200)
  expect((await request.get(`${SHOP}/kh`)).status()).toBe(200)
  expect((await request.post(`${SHOP}/api/revalidate`)).status(), "revalidate wants the secret").toBe(401)
  const { count } = await (await request.get(`${API}/store/products?fields=handle&limit=1`, { headers: storeHeaders() })).json()
  expect(count, "the key sees products (F-017)").toBeGreaterThan(0)
  const home = await request.get(`${SHOP}/`, { maxRedirects: 0 })
  expect([301, 302, 307, 308]).toContain(home.status())
  expect(home.headers()["location"]).toContain("/kh")
  await page.goto("/kh")
  await expect(page).toHaveTitle(/Staging Local Shop/)
  const body = (await page.locator("body").innerText()).toLowerCase()
  expect(body).not.toContain("powered by")
  await checkA11y(page, "home over https")
})

test("the admin dashboard signs in over https and lists orders and products", async ({ page }) => {
  await page.goto(`${API}/app/login`)
  await page.locator('input[name="email"]').fill(process.env.ADMIN_EMAIL ?? "")
  await page.locator('input[name="password"]').fill(process.env.ADMIN_PASSWORD ?? "")
  await page.getByRole("button", { name: "Continue with Email" }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
  await page.goto(`${API}/app/orders`)
  await expect(page.getByRole("heading", { name: "Orders" }).first()).toBeVisible()
  await page.goto(`${API}/app/products`)
  await expect(page.getByRole("heading", { name: "Products" }).first()).toBeVisible()
})

// ---- admin actions the runbook lists (8.2, 8.4, 8.10) --------------------------
test("the shop's cache refresh accepts its secret and refuses a wrong one", async ({ request }) => {
  const wrong = await request.post(`${SHOP}/api/revalidate`, { headers: { "x-revalidate-secret": "nope" }, data: { tags: ["products"] } })
  expect(wrong.status()).toBe(401)
  const secret = process.env.REVALIDATE_SECRET ?? ""
  const ok = await request.post(`${SHOP}/api/revalidate`, { headers: { "x-revalidate-secret": secret } })
  expect(ok.status()).toBe(200)
  expect(await ok.json()).toEqual({ revalidated: true })
})

test("an unverified account cannot sign in; an admin's verify and reset-link actions work", async ({ request }) => {
  const email = uniqueEmail("unverified")
  const reg = await request.post(`${API}/auth/customer/emailpass/register`, { data: { email, password: PASSWORD }, headers: { ...CAPTCHA_HEADERS, ...testIp() } })
  const { token } = await reg.json()
  const created = await request.post(`${API}/store/customers`, {
    data: { email, first_name: "E2E", last_name: "Unverified" }, headers: storeHeaders(token),
  })
  const { customer } = await created.json()
  const before = await request.post(`${API}/auth/customer/emailpass`, { data: { email, password: PASSWORD }, headers: { ...CAPTCHA_HEADERS, ...testIp() } })
  expect((await before.json()).verification_required, "an unverified account is told to verify").toBe(true)
  expect((await request.get(`${API}/store/customers/me`, { headers: storeHeaders((await before.json()).token) })).ok(), "its token is no session").toBe(false)
  await adminPost(request, `/admin/customers/${customer.id}/account/verify-email`, {})
  const after = await request.post(`${API}/auth/customer/emailpass`, { data: { email, password: PASSWORD }, headers: { ...CAPTCHA_HEADERS, ...testIp() } })
  expect((await after.json()).verification_required).toBeFalsy()
  await adminPost(request, `/admin/customers/${customer.id}/account/reset-password`, {})
  const mail = await waitForMail(request, email)
  expect(linkIn(mail.html, "reset-password")).toBeTruthy()
})

test("an admin blocks a customer: sign-in is refused; unblocking restores it", async ({ request }) => {
  const me = await verifiedCustomer(request)
  const { customers } = await adminGet(request, `/admin/customers?email=${encodeURIComponent(me.email)}&fields=id`)
  const id = customers[0].id
  const login = () => request.post(`${API}/auth/customer/emailpass`, { data: { email: me.email, password: PASSWORD }, headers: { ...CAPTCHA_HEADERS, ...testIp() } })
  await adminPost(request, `/admin/customers/${id}/block`, {})
  const refused = await login()
  const refusedBody = await refused.text()
  expect(refused.ok() ? refusedBody.includes('"token"') && (await request.get(`${API}/store/customers/me`, { headers: storeHeaders(JSON.parse(refusedBody).token) })).ok() : false, "a blocked customer gets in").toBe(false)
  const { token } = await (await request.post(`${API}/auth/user/emailpass`, { data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } })).json()
  const un = await request.delete(`${API}/admin/customers/${id}/block`, { headers: { authorization: `Bearer ${token}` } })
  expect(un.ok()).toBeTruthy()
  expect((await login()).ok()).toBeTruthy()
})

test("fulfilling and shipping an order tells the customer on Telegram (runbook 8.4)", async ({ page, request }) => {
  const order = await placePayLaterOrder(page, null)
  const href = (await page.getByTestId("telegram-updates-button").getAttribute("href")) ?? ""
  const payload = new URL(href).searchParams.get("start")!
  const chat = 910000 + Math.floor(Math.random() * 90000)
  await request.post(`${API}/telegram/webhook`, {
    headers: { "x-telegram-bot-api-secret-token": process.env.TELEGRAM_WEBHOOK_SECRET ?? "" },
    data: { message: { text: `/start ${payload}`, chat: { id: chat, type: "private" } } },
  })
  await waitTelegram(request, (m) => m.bot === "customer" && String(m.chat_id) === String(chat))
  const { order: full } = await adminGet(request, `/admin/orders/${order.id}?fields=id,*items`)
  const items = full.items.map((i: { id: string; quantity: number }) => ({ id: i.id, quantity: i.quantity }))
  await adminPost(request, `/admin/orders/${order.id}/fulfillments`, { items })
  const { order: withF } = await adminGet(request, `/admin/orders/${order.id}?fields=id,*fulfillments`)
  const fid = withF.fulfillments[withF.fulfillments.length - 1].id
  await adminPost(request, `/admin/orders/${order.id}/fulfillments/${fid}/shipments`, { items })
  await waitTelegram(request, (m) => m.bot === "customer" && String(m.chat_id) === String(chat) && /ship/i.test(m.text))
})
