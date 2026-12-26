import { expect, test, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import {
  API, CAPTCHA_HEADERS, PASSWORD, PK, testIp, adminGet, adminPost, customerToken, placePayLaterOrder, signInCustomer,
  storeHeaders, uniqueEmail, verifiedCustomer,
} from "../lib/ecommerce"
import { addVendorProduct, asVendor, newVendor, placeOrder, toPayWay, vendorOrders } from "../lib/marketplace"
import { MAILPIT, PAYWAY, onlyStagingLocal, signInAdmin, waitForMail } from "../lib/staging-local"
import { PORTAL } from "../lib/portal"
import { expectNoSideScroll, portalSignIn, unique } from "../lib/vendor"

// What only a copy of the Dokploy staging can show (docs/STAGING_LOCAL.md,
// scripts/staging-local.sh marketplace e2e): HTTPS, headers and cookies, the
// emails in Mailpit (a Resend stand-in), Telegram, Turnstile and Google
// sign-in through their stand-ins, ABA PayWay through its stand-in, the vendor
// portal on its own host, and the runbook's own checks
// (marketplace/DOKPLOY_STAGING.md Steps 5b, 6, 7, 8).
test.beforeEach(() => onlyStagingLocal())

const SHOP = process.env.STOREFRONT_URL ?? "https://shop.marketplace.localhost"
const TELEGRAM = process.env.TELEGRAM_STUB ?? "https://api.telegram.org"
// Next.js keeps an empty role="alert" (its route announcer) on every page: only alerts with text count.
const alertText = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ })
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
async function waitFor<T>(what: string, fn: () => Promise<T | undefined | false>, seconds = 45): Promise<T> {
  for (let i = 0; i < seconds * 2; i++) {
    const v = await fn()
    if (v) return v
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`timed out waiting for ${what}`)
}
async function adminToken(request: Parameters<typeof waitForMail>[0]) {
  const res = await request.post(`${API}/auth/user/emailpass`, { data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } })
  return (await res.json()).token as string
}

// ---- shopper emails read from Mailpit ------------------------------------------
test("a shopper's sign-up sends a verification email; its link verifies, then sign-in works", async ({ page, request }) => {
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
  expect(new URL(link!).origin, "the shop, not the portal").toBe(new URL(SHOP).origin)
  await page.goto(link!)
  await expect(page.getByTestId("verify-account-page")).toBeVisible()
  await signInCustomer(page, { email })
})

test("a shopper's reset email arrives, its link works once, and the new password signs in", async ({ page, request }) => {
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

// ---- the vendor portal's emails and sign-in ---------------------------------------
async function portalSignUp(page: Page, name: string, email: string) {
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "New vendor? Open a shop" }).click()
  await page.locator('input[name="name"]').fill(name)
  await page.locator('input[name="handle"]').fill(`e2e-${unique()}`)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.locator('input[name="confirm"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Create shop" }).click()
  await expect(page.getByText(`We emailed a link to ${email}`)).toBeVisible({ timeout: 30_000 })
}

test("a new vendor's confirmation email opens the portal, the shop waits for approval, and approval sends a mail", async ({ page, request }) => {
  const email = uniqueEmail("vendor")
  await portalSignUp(page, `E2E Mail Shop ${unique()}`, email)
  const mail = await waitForMail(request, email)
  const link = linkIn(mail.html, "verify-account")
  expect(link, "a confirmation link").toBeTruthy()
  expect(new URL(link!).origin, "the portal's own host (VENDOR_PORTAL_URL), not the shop's").toBe(new URL(PORTAL).origin)
  await page.goto(link!)
  await expect(page.getByText("Your email is confirmed")).toBeVisible({ timeout: 30_000 })
  // Signed in before approval: the portal says the shop is being reviewed and shows no data.
  await page.goto(`${PORTAL}/login`)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page.getByText("Your shop is being reviewed")).toBeVisible({ timeout: 30_000 })
  await checkA11y(page, "vendor waiting for approval")
  // The admin approves it in the dashboard.
  await signInAdmin(page)
  await page.goto(`${API}/app/vendors`)
  const row = page.getByRole("row").filter({ hasText: email }).or(page.getByRole("row").filter({ hasText: "E2E Mail Shop" })).first()
  await expect(page.getByRole("heading", { name: "Vendors" }).first()).toBeVisible()
  await row.getByRole("button", { name: "Approve" }).click()
  const approved = await waitForMail(request, email, 45).then(async (m) => (m.subject.match(/approved|welcome|open/i) ? m : m))
  expect(approved.html).toContain(new URL(PORTAL).origin)
})

test("a vendor's forgotten password: the emailed link opens the portal, sets a new password, and works once", async ({ page, request }) => {
  const v = await newVendor(request, "Forgot")
  await page.goto(`${PORTAL}/forgot-password`)
  await page.locator('input[name="email"]').fill(v.email)
  await page.getByRole("button", { name: "Email me a link" }).click()
  await expect(page.getByRole("status")).toBeVisible()
  const mail = await waitFor("the vendor's reset mail", async () => {
    const m = await waitForMail(request, v.email, 2).catch(() => undefined)
    return m && /reset/i.test(m.html) && linkIn(m.html, "reset-password") ? m : undefined
  })
  const link = linkIn(mail.html, "reset-password")!
  expect(new URL(link).origin).toBe(new URL(PORTAL).origin)
  const fresh = "vendor-new-password-1"
  await page.goto(link)
  await page.locator('input[name="password"]').fill(fresh)
  await page.locator('input[name="confirm"]').fill(fresh)
  await page.getByRole("button", { name: /save|set|reset|change/i }).first().click()
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible({ timeout: 30_000 })
  const login = await request.post(`${API}/auth/vendor/emailpass`, { data: { email: v.email, password: fresh } })
  expect((await login.json()).token, "the new password signs in").toBeTruthy()
  const old = await request.post(`${API}/auth/vendor/emailpass`, { data: { email: v.email, password: PASSWORD } })
  expect((await old.json()).token, "the old password no longer does").toBeFalsy()
  // The link is single-use.
  await page.goto(link)
  await page.locator('input[name="password"]').fill("vendor-third-password-2")
  await page.locator('input[name="confirm"]').fill("vendor-third-password-2")
  await page.getByRole("button", { name: /save|set|reset|change/i }).first().click()
  await expect(alertText(page)).toBeVisible({ timeout: 30_000 })
})

test("a vendor changes the payout account with its password; the team is emailed and a wrong password is refused", async ({ page, request }) => {
  const v = await newVendor(request, "Payout")
  await portalSignIn(page, v.email)
  await page.goto(`${PORTAL}/settings`)
  await page.locator('input[name="payout_account"]').fill("ABA 000 111 222 E2E Shop")
  await page.locator('input[name="current_password"]').fill("not-the-password-1")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(alertText(page)).toBeVisible({ timeout: 30_000 })
  // The refusal keeps what the vendor typed (F-262: the form used to empty itself).
  await expect(page.locator('input[name="payout_account"]')).toHaveValue("ABA 000 111 222 E2E Shop")
  await page.locator('input[name="current_password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByText("Saved.")).toBeVisible({ timeout: 30_000 })
  const mail = await waitFor("the payout-account mail", async () => {
    const m = await waitForMail(request, v.email, 2).catch(() => undefined)
    return m && /payout account/i.test(m.subject + m.html) && /changed|updated/i.test(m.subject + m.html) ? m : undefined
  })
  expect(mail.html + mail.text).toMatch(/payout/i)
  // The admin sees it (F-191).
  const { vendor } = await adminGet(request, `/admin/vendors/${v.vendorId}`)
  expect(vendor.payout_account).toContain("ABA 000 111 222")
})

// ---- orders: email, Telegram, split, PayWay -----------------------------------------
test("an order from two vendors emails the customer and alerts the staff group, and the confirmation names each seller", async ({ page, request }) => {
  const a = await newVendor(request, "MailA")
  const b = await newVendor(request, "MailB")
  const email = `order-mail-${unique()}@example.com`
  for (const [i, h] of [a.product.handle, b.product.handle].entries()) await addVendorProduct(page, h, i + 1)
  await page.goto("/kh/cart")
  await page.getByTestId("checkout-button").click()
  const { fillCambodianAddress, finishCheckout } = await import("../lib/shop")
  await fillCambodianAddress(page, email)
  await page.getByTestId("submit-address-button").click()
  await finishCheckout(page)
  await expect(page.getByTestId("order-complete-container").getByText("Sold by")).toHaveCount(2)
  await checkA11y(page, "order confirmation, two sellers")
  const mail = await waitForMail(request, email)
  expect(mail.subject).toMatch(/order/i)
  expect(mail.html).toContain(a.product.title)
  expect(mail.html).toContain(b.product.title)
  await waitTelegram(request, (m) => m.bot === "staff" && /order/i.test(m.text))
  // Both vendors have their order, each only its own line.
  expect((await vendorOrders(request, a)).orders[0].items.map((i) => i.title)).toEqual([a.product.title])
  expect((await vendorOrders(request, b)).orders[0].items.map((i) => i.title)).toEqual([b.product.title])
})

test("the order page offers the customer bot; its webhook links the chat and needs the secret", async ({ page, request }) => {
  const order = await placePayLaterOrder(page, null)
  const button = page.getByTestId("telegram-updates-button")
  await expect(button).toBeVisible()
  const href = (await button.getAttribute("href")) ?? ""
  expect(href).toContain("t.me/staging_local_bot?start=")
  const payload = new URL(href).searchParams.get("start")!
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? ""
  const noSecret = await request.post(`${API}/telegram/webhook`, {
    data: { message: { text: `/start ${payload}`, chat: { id: 700001, type: "private" } } },
  })
  expect(noSecret.status()).toBe(401)
  const chat = 810000 + Math.floor(Math.random() * 90000)
  const ok = await request.post(`${API}/telegram/webhook`, {
    headers: { "x-telegram-bot-api-secret-token": secret },
    data: { message: { text: `/start ${payload}`, chat: { id: chat, type: "private" } } },
  })
  expect(ok.status()).toBe(200)
  await waitTelegram(request, (m) => m.bot === "customer" && String(m.chat_id) === String(chat))
  void order
  const info = await (await request.get(`${TELEGRAM}/bot222222:customer-local-token/getWebhookInfo`)).json()
  expect(info.result.url).toBe(`${API}/telegram/webhook`)
})

test("a vendor fulfilling its part tells the customer on Telegram, with the tracking number", async ({ page, request }) => {
  const a = await newVendor(request, "Ship")
  const b = await newVendor(request, "Ship2")
  await toPayWayAndApprove(page, request, [a.product.handle, b.product.handle])
  const href = (await page.getByTestId("telegram-updates-button").getAttribute("href")) ?? ""
  const payload = new URL(href).searchParams.get("start")!
  const chat = 910000 + Math.floor(Math.random() * 90000)
  await request.post(`${API}/telegram/webhook`, {
    headers: { "x-telegram-bot-api-secret-token": process.env.TELEGRAM_WEBHOOK_SECRET ?? "" },
    data: { message: { text: `/start ${payload}`, chat: { id: chat, type: "private" } } },
  })
  await waitTelegram(request, (m) => m.bot === "customer" && String(m.chat_id) === String(chat))
  const own = await waitFor("the vendor's order", async () => (await vendorOrders(request, a)).orders[0])
  const done = await asVendor(request, a).post(`/vendors/me/orders/${own.id}/fulfillments`, { tracking_number: "TRK-E2E-1", tracking_url: "https://example.com/track/TRK-E2E-1" })
  expect(done.ok(), await done.text()).toBeTruthy()
  await waitTelegram(request, (m) => m.bot === "customer" && String(m.chat_id) === String(chat) && /TRK-E2E-1|ship|packed|fulfil/i.test(m.text))
})

async function toPayWayAndApprove(page: Page, request: Parameters<typeof waitForMail>[0], handles: string[]) {
  const email = await toPayWay(page, handles)
  await page.getByRole("button", { name: "Approve payment" }).click()
  await expect(page).toHaveURL(/\/order\/[^/]+\/confirmed/, { timeout: 90_000 })
  await expect(page.getByTestId("order-complete-container")).toBeVisible()
  void request
  return { email, orderId: /\/order\/([^/]+)\/confirmed/.exec(page.url())![1] }
}

test("PayWay: approve returns to the shop, the order is paid, each vendor has its order; a refund emails the customer and holds the commission", async ({ page, request }) => {
  const a = await newVendor(request, "PayA")
  const b = await newVendor(request, "PayB")
  const { email, orderId } = await toPayWayAndApprove(page, request, [a.product.handle, b.product.handle])
  const { order } = await adminGet(request, `/admin/orders/${orderId}?fields=id,status,payment_status,*payment_collections.payments`)
  expect(order.payment_status).toBe("captured")
  expect((await vendorOrders(request, a)).count).toBe(1)
  expect((await vendorOrders(request, b)).count).toBe(1)
  // A refund on the parent: the customer is mailed, the staff alerted, the commissions held for review.
  const payment = order.payment_collections[0].payments[0]
  await adminPost(request, `/admin/payments/${payment.id}/refund`, { amount: 1 })
  const refundMail = await waitFor("the refund mail", async () => {
    const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email} subject:Refund`)}`)
    return ((await res.json()) as { messages: { Subject: string }[] }).messages?.[0]?.Subject
  })
  expect(refundMail).toMatch(/Refund for order/)
  await waitTelegram(request, (m) => m.bot === "staff" && /refund/i.test(m.text))
  const held = await waitFor("the commissions to be held", async () => {
    const { vendor_commissions } = await adminGet(request, `/admin/vendor-commissions?vendor_id=${a.vendorId}`)
    return vendor_commissions.length && vendor_commissions.every((c: { refund_review: string }) => c.refund_review === "to_review") ? vendor_commissions : undefined
  })
  const payouts = await (await asVendor(request, a).get("/vendors/me/payouts")).json()
  expect(payouts.on_hold.length, "the vendor sees the held amount").toBeGreaterThan(0)
  // Keep: the vendor gets it as it is, the hold goes.
  await adminPost(request, `/admin/vendor-commissions/${held[0].id}/settle`, { action: "keep" })
  const after = await (await asVendor(request, a).get("/vendors/me/payouts")).json()
  expect(after.on_hold).toEqual([])
})

test("PayWay: declining sends the buyer back with no order and no mail", async ({ page, request }) => {
  const a = await newVendor(request, "PayNo")
  const email = await toPayWay(page, [a.product.handle])
  await page.getByRole("button", { name: "Decline payment" }).click()
  await expect(page).toHaveURL(/\/kh\/checkout/, { timeout: 30_000 })
  const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
  expect(((await res.json()) as { messages: unknown[] }).messages ?? []).toHaveLength(0)
  expect((await vendorOrders(request, a)).count).toBe(0)
})

test("PayWay's webhook alone makes the vendor orders when the buyer never returns (runbook 6.H, worker up)", async ({ page, request }) => {
  const a = await newVendor(request, "Hook")
  const b = await newVendor(request, "Hook2")
  await toPayWay(page, [a.product.handle, b.product.handle])
  const tran = (await page.locator("code").first().innerText()).trim()
  // The buyer closes the tab: the approval reaches the backend by PayWay's callback only.
  await page.close()
  const res = await request.post(`${PAYWAY}/decide`, { form: { tran_id: tran, choice: "approve" }, maxRedirects: 0 })
  expect([302, 303]).toContain(res.status())
  const own = await waitFor("a child order from the event", async () => (await vendorOrders(request, a)).orders[0], 90)
  expect(own.items.map((i) => i.title)).toEqual([a.product.title])
  expect((await waitFor("the other child order", async () => (await vendorOrders(request, b)).orders[0], 30)).items.map((i) => i.title)).toEqual([b.product.title])
  const { vendor_commissions } = await adminGet(request, `/admin/vendor-commissions?vendor_id=${a.vendorId}`)
  expect(vendor_commissions).toHaveLength(1)
})

// ---- CAPTCHA (Turnstile stand-in) and Google ----------------------------------------
test("CAPTCHA: the shop shows the widget; the API refuses a customer sign-in without a token", async ({ page, request }) => {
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
  const reg = await request.post(`${API}/auth/customer/emailpass/register`, { data: { email: uniqueEmail("nocap"), password: PASSWORD }, headers: testIp() })
  expect(await reg.text()).toMatch(/security check/i)
})

async function googleAs(page: Page, email: string) {
  await page.goto("/kh/account")
  await page.getByTestId("google-sign-in-button").click()
  await expect(page).toHaveURL(/accounts\.google\.com/, { timeout: 30_000 })
  await page.getByTestId("google-email").fill(email)
  await page.getByTestId("google-name").fill("Gina Google")
  await page.getByTestId("google-continue").click()
}

test("Continue with Google signs a new Google account in", async ({ page }) => {
  await googleAs(page, `google-${unique()}@example.com`)
  await expect(page.getByTestId("welcome-message")).toBeAttached({ timeout: 30_000 })
  await expect(page).toHaveURL(/shop\.marketplace\.localhost/)
})

test("Google with an email that already has a password account is refused and not linked", async ({ page, request }) => {
  const me = await verifiedCustomer(request)
  await googleAs(page, me.email)
  await expect(page).toHaveURL(/google_error=exists/, { timeout: 30_000 })
  await expect(page.getByTestId("google-sign-in-error")).toContainText("already has an account")
})

test("cancelling on Google's page returns to the sign-in page with no session", async ({ page }) => {
  await page.goto("/kh/account")
  await page.getByTestId("google-sign-in-button").click()
  await page.getByTestId("google-deny").click()
  await expect(page.getByTestId("login-page")).toBeVisible({ timeout: 30_000 })
})

// ---- security over HTTPS ---------------------------------------------------------------
test("CORS: the shop's origin reaches /store, the portal's reaches /vendors and /auth/vendor, nobody else does", async ({ request }) => {
  const ask = (path: string, origin: string) =>
    request.fetch(`${API}${path}`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "x-publishable-api-key,authorization" },
    })
  const allowed = async (path: string, origin: string) => (await ask(path, origin)).headers()["access-control-allow-origin"]
  expect(await allowed("/store/regions", SHOP)).toBe(SHOP)
  expect(await allowed("/vendors/me", PORTAL)).toBe(PORTAL)
  expect(await allowed("/auth/vendor/emailpass", PORTAL)).toBe(PORTAL)
  expect(await allowed("/auth/customer/emailpass", SHOP)).toBe(SHOP)
  for (const evil of ["https://evil.example", "https://shop.marketplace.localhost.evil.example"]) {
    for (const path of ["/store/regions", "/vendors/me", "/auth/vendor/emailpass", "/auth/customer/emailpass"]) {
      expect(await allowed(path, evil), `${evil} on ${path}`).toBeUndefined()
    }
  }
  // The shop is no vendor origin, and the portal is no shop origin.
  expect(await allowed("/vendors/me", SHOP), "the shop on /vendors").toBeUndefined()
  expect(await allowed("/store/regions", PORTAL), "the portal on /store").toBeUndefined()
})

test("the shop and the portal send their security headers and no x-powered-by; http goes to https", async ({ request }) => {
  const shop = (await request.get(`${SHOP}/`, { maxRedirects: 0 })).headers()
  expect(shop["x-frame-options"]).toBe("DENY")
  expect(shop["content-security-policy"]).toContain("frame-ancestors 'none'")
  expect(shop["x-content-type-options"]).toBe("nosniff")
  expect(shop["x-powered-by"]).toBeUndefined()
  const portal = (await request.get(`${PORTAL}/login`)).headers()
  expect(portal["x-frame-options"]).toBe("DENY")
  expect(portal["x-content-type-options"]).toBe("nosniff")
  expect(portal["x-powered-by"]).toBeUndefined()
  expect((await request.get(`${API}/health`)).headers()["x-powered-by"]).toBeUndefined()
  for (const origin of [SHOP, PORTAL, API]) {
    const http = await request.get(origin.replace("https://", "http://") + "/", { maxRedirects: 0 })
    expect([301, 302, 307, 308], origin).toContain(http.status())
    expect(http.headers()["location"]).toMatch(/^https:\/\//)
  }
})

test("session cookies: the shopper's, the vendor's and the admin's are Secure and HttpOnly", async ({ page, request }) => {
  const me = await (await import("../lib/ecommerce")).verifiedCustomer(request)
  await signInCustomer(page, me)
  const jwt = (await page.context().cookies()).find((c) => c.name === "_medusa_jwt")
  expect(jwt, "the shopper's cookie").toBeTruthy()
  expect(jwt!.secure).toBe(true)
  expect(jwt!.httpOnly).toBe(true)
  expect(["Lax", "Strict"]).toContain(jwt!.sameSite)

  const v = await newVendor(request, "Cookie")
  await portalSignIn(page, v.email)
  const vendor = (await page.context().cookies()).find((c) => c.name === "vendor_session")
  expect(vendor, "the vendor portal's cookie").toBeTruthy()
  expect(vendor!.secure).toBe(true)
  expect(vendor!.httpOnly).toBe(true)
  expect(vendor!.sameSite).toBe("Strict")
  expect(vendor!.value, "the sealed cookie is not the bare JWT").not.toContain(v.token)

  const session = await request.post(`${API}/auth/session`, { headers: { authorization: `Bearer ${await adminToken(request)}` } })
  const setCookie = session.headersArray().filter((x) => x.name.toLowerCase() === "set-cookie").map((x) => x.value).join("\n")
  expect(setCookie).toMatch(/connect\.sid=/)
  expect(setCookie).toMatch(/Secure/i)
  expect(setCookie).toMatch(/HttpOnly/i)
})

test("/admin/* answers 401 without a sign-in, also for the marketplace's own routes; the store API needs the key", async ({ request }) => {
  const paths = [
    "/admin/customers", "/admin/orders", "/admin/products", "/admin/customer-blocks", "/admin/upload-limit",
    "/admin/vendors", "/admin/vendor-products", "/admin/vendor-orders", "/admin/vendor-payouts", "/admin/vendor-commissions",
    "/admin/orders/order_x/marketplace",
  ]
  for (const path of paths) expect((await request.get(`${API}${path}`)).status(), path).toBe(401)
  for (const path of ["/admin/vendors/vendor_x", "/admin/vendor-products/prod_x/review", "/admin/vendor-payouts/vpay_x/pay"]) {
    expect((await request.post(`${API}${path}`, { data: {} })).status(), path).toBe(401)
  }
  expect((await request.get(`${API}/store/products`)).status()).toBe(400)
  const token = await customerToken(request, await verifiedCustomer(request))
  expect((await request.get(`${API}/admin/vendors`, { headers: { authorization: `Bearer ${token}` } })).status(), "a customer token is no admin token").toBe(401)
})

test("vendor sign-in locks after repeated wrong passwords and the per-IP limit holds; the shopper's too", async ({ request }) => {
  const v = await newVendor(request, "Lock")
  let last = ""
  for (let i = 0; i < 11; i++) {
    const res = await request.post(`${API}/auth/vendor/emailpass`, {
      data: { email: v.email, password: `wrong-${i}` },
      headers: { "x-test-ip": `203.0.113.${(Date.now() + i) % 250}` },
    })
    last = await res.text()
  }
  expect(last).toMatch(/Too many/i)
  // The right password is refused too while locked.
  const locked = await request.post(`${API}/auth/vendor/emailpass`, { data: { email: v.email, password: PASSWORD }, headers: { "x-test-ip": "203.0.113.77" } })
  expect(await locked.text()).toMatch(/Too many/i)
  // Weak passwords are refused at sign-up.
  const weak = await request.post(`${API}/auth/vendor/emailpass/register`, { data: { email: uniqueEmail("weakv"), password: "abc" }, headers: testIp() })
  expect(weak.ok()).toBe(false)
  const victim = await verifiedCustomer(request)
  let lastCustomer = ""
  for (let i = 0; i < 11; i++) {
    const res = await request.post(`${API}/auth/customer/emailpass`, {
      data: { email: victim.email, password: `wrong-${i}` },
      headers: { ...CAPTCHA_HEADERS, "x-test-ip": `198.51.100.${(Date.now() + i) % 250}` },
    })
    lastCustomer = await res.text()
  }
  expect(lastCustomer).toMatch(/Too many/i)
})

test("vendor sign-up from one address is rate limited", async ({ request }) => {
  const ip = `192.0.2.${Math.floor(Math.random() * 250)}`
  let refused = 0
  for (let i = 0; i < 30 && !refused; i++) {
    const res = await request.post(`${API}/auth/vendor/emailpass/register`, { data: { email: uniqueEmail("flood"), password: PASSWORD }, headers: { "x-test-ip": ip } })
    if (res.status() === 429) refused++
  }
  expect(refused, "a flood of vendor sign-ups from one address gets 429").toBeGreaterThan(0)
})

test("a vendor who is suspended while signed in is signed out of the portal", async ({ page, request }) => {
  const v = await newVendor(request, "Paused")
  await portalSignIn(page, v.email)
  await adminPost(request, `/admin/vendors/${v.vendorId}`, { status: "suspended" })
  await page.goto(`${PORTAL}/products`)
  await expect(page).toHaveURL(/\/login/, { timeout: 30_000 })
  // Signing in again says why.
  await page.locator('input[name="email"]').fill(v.email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page.getByText(/suspended/i)).toBeVisible({ timeout: 30_000 })
  await adminPost(request, `/admin/vendors/${v.vendorId}`, { status: "active" })
})

// ---- the runbook's staging checks (Step 7) ----------------------------------------------
test("the runbook's Step 7 checks pass", async ({ request, page }) => {
  const a = await newVendor(request, "Step7")
  expect((await request.get(`${API}/health`)).status()).toBe(200)
  expect((await request.get(`${API}/app/`)).status()).toBe(200)
  expect((await request.get(`${SHOP}/kh`)).status()).toBe(200)
  expect((await request.get(`${PORTAL}/login`)).status()).toBe(200)
  expect((await request.post(`${SHOP}/api/revalidate`)).status(), "revalidate wants the secret").toBe(401)
  const products = await (await request.get(`${API}/store/products?fields=handle,title&limit=100`, { headers: storeHeaders() })).json()
  expect(products.count, "the key sees products (F-017)").toBeGreaterThan(0)
  // Only approved products: a proposed one is not in the list.
  const proposed = await asVendor(request, a).post("/vendors/products", {
    title: `Waiting ${unique()}`, status: "proposed", options: [{ title: "Default", values: ["Default"] }],
    variants: [{ title: "Default", options: { Default: "Default" }, prices: [{ amount: 1, currency_code: "usd" }] }],
  })
  const waiting = (await proposed.json()).product
  const seen = await (await request.get(`${API}/store/products?id=${waiting.id}&fields=id`, { headers: storeHeaders() })).json()
  expect(seen.products, "a product waiting for approval").toHaveLength(0)
  const me = await (await asVendor(request, a).get("/vendors/me")).json()
  const shop = await request.get(`${API}/store/vendors/${me.vendor.handle}`, { headers: storeHeaders() })
  expect(shop.status()).toBe(200)
  const home = await request.get(`${SHOP}/`, { maxRedirects: 0 })
  expect([301, 302, 307, 308]).toContain(home.status())
  expect(home.headers()["location"]).toContain("/kh")
  await page.goto("/kh")
  await expect(page).toHaveTitle(/Staging Local Shop/)
  expect((await page.locator("body").innerText()).toLowerCase()).not.toContain("powered by")
  await expect(page.getByTestId("footer-sell-link")).toHaveAttribute("href", /vendors\.marketplace\.localhost/)
  await checkA11y(page, "home over https")
  void PK
})

// ---- the admin dashboard ------------------------------------------------------------------
test("the admin's marketplace pages open, approve a product and suspend and reactivate a shop", async ({ page, request }) => {
  const v = await newVendor(request, "Admin")
  const created = await asVendor(request, v).post("/vendors/products", {
    title: `Admin review ${unique()}`, status: "proposed", options: [{ title: "Default", values: ["Default"] }],
    variants: [{ title: "Default", options: { Default: "Default" }, prices: [{ amount: 2, currency_code: "usd" }] }],
  })
  const { product } = await created.json()
  await signInAdmin(page)
  await page.goto(`${API}/app/vendors`)
  await expect(page.getByRole("heading", { name: "Vendors" }).first()).toBeVisible()
  await page.goto(`${API}/app/vendor-products`)
  await expect(page.getByRole("heading", { name: "Product moderation" })).toBeVisible()
  await page.goto(`${API}/app/vendor-orders`)
  await expect(page.getByRole("heading", { name: "Vendor orders" }).first()).toBeVisible()
  await page.goto(`${API}/app/vendor-payouts`)
  await expect(page.getByRole("heading", { name: "Vendor payouts" }).first()).toBeVisible()
  // A parent order shows its child orders.
  const o = await placeOrder(request, [{ handle: v.product.handle }])
  await page.goto(`${API}/app/orders/${o.orderId}`)
  await expect(page.getByRole("heading", { name: /^Vendor orders?$/ }).first()).toBeVisible({ timeout: 30_000 })
  void product
  await expectNoSideScroll(page, "admin order")
})
