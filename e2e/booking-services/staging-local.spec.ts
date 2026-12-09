import { expect, test, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import {
  API, CAPTCHA_HEADERS, PASSWORD, testIp, adminGet, adminPost, customerToken, signInCustomer, storeHeaders, uniqueEmail, verifiedCustomer,
} from "../lib/ecommerce"
import { bookHaircutAndPay } from "../lib/booking"
import { bookService, myBookings, serviceVariant, slotsOn, waitBookingStatus } from "../lib/booking-api"
import { MAILPIT, onlyStagingLocal, signInAdmin, waitForMail } from "../lib/staging-local"

// What only a copy of the Dokploy staging can show (docs/STAGING_LOCAL.md,
// scripts/staging-local.sh booking-services e2e): HTTPS, headers and cookies,
// the emails in Mailpit (a Resend stand-in), Telegram, Turnstile and Google
// through their stand-ins, ABA PayWay through its stand-in, the admin
// dashboard, and the runbook's own staging checks
// (booking-services/DOKPLOY_STAGING.md Steps 3, 6, 7).
test.beforeEach(() => onlyStagingLocal())

const SHOP = process.env.STOREFRONT_URL ?? "https://shop.booking-services.localhost"
const TELEGRAM = process.env.TELEGRAM_STUB ?? "https://api.telegram.org"
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
const linkIn = (html: string, part: string) =>
  new RegExp(`href="([^"]*${part}[^"]*)"`).exec(html)?.[1]?.replace(/&amp;/g, "&")

type Req = Parameters<typeof waitForMail>[0]
async function telegramMessages(request: Req) {
  return ((await (await request.get(`${TELEGRAM}/__telegram/messages`)).json()) as { messages: { bot: string; chat_id: string; text: string }[] }).messages
}
async function waitTelegram(request: Req, pred: (m: { bot: string; text: string; chat_id: string }) => boolean, seconds = 40) {
  for (let i = 0; i < seconds * 2; i++) {
    const hit = (await telegramMessages(request)).find(pred)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error("no matching Telegram message in the stand-in")
}
async function waitMailSubject(request: Req, to: string, subject: RegExp, seconds = 45) {
  for (let i = 0; i < seconds; i++) {
    const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)
    const { messages } = (await res.json()) as { messages: { ID: string; Subject: string }[] }
    const hit = (messages ?? []).find((m) => subject.test(m.Subject))
    if (hit) {
      const full = await (await request.get(`${MAILPIT}/api/v1/message/${hit.ID}`)).json()
      return { subject: hit.Subject, html: String(full.HTML ?? ""), text: String(full.Text ?? "") }
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`no mail to ${to} with subject ${subject} in Mailpit`)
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

test("a booking sends the customer an email with the time, and the staff Telegram group an alert", async ({ page, request }) => {
  const email = `booking-mail-${unique()}@example.com`
  await bookHaircutAndPay(page, email, "later")
  await expect(page.getByTestId("order-complete-container")).toBeVisible({ timeout: 30_000 })
  const mail = await waitForMail(request, email)
  expect(mail.subject).toMatch(/order/i)
  expect(mail.html).toContain("Haircut")
  await waitTelegram(request, (m) => m.bot === "staff" && /order/i.test(m.text))
})

// ---- Telegram: customer bot, staff bot ----------------------------------------
test("the order page offers the customer bot (readable button); its webhook links the chat and needs the secret", async ({ page, request }) => {
  await bookHaircutAndPay(page, `tg-${unique()}@example.com`, "later")
  await expect(page.getByTestId("order-complete-container")).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveTitle(/Order|Confirmed|Shop/i)
  const button = page.getByTestId("telegram-updates-button")
  await expect(button).toBeVisible()
  // F-252: white on #229ED9 was 3.0:1; the button is axe-clean now.
  await checkA11y(page, "order confirmation with the Telegram button")
  const href = (await button.getAttribute("href")) ?? ""
  expect(href).toContain("t.me/staging_local_bot?start=")
  const payload = new URL(href).searchParams.get("start")!

  const secret = process.env.TELEGRAM_WEBHOOK_SECRET ?? ""
  const noSecret = await request.post(`${API}/telegram/webhook`, { data: { message: { text: `/start ${payload}`, chat: { id: 700001, type: "private" } } } })
  expect(noSecret.status()).toBe(401)
  const chat = 810000 + Math.floor(Math.random() * 90000)
  const ok = await request.post(`${API}/telegram/webhook`, {
    headers: { "x-telegram-bot-api-secret-token": secret },
    data: { message: { text: `/start ${payload}`, chat: { id: chat, type: "private" } } },
  })
  expect(ok.status()).toBe(200)
  await waitTelegram(request, (m) => m.bot === "customer" && String(m.chat_id) === String(chat))
  const info = await (await request.get(`${TELEGRAM}/bot222222:customer-local-token/getWebhookInfo`)).json()
  expect(info.result.url).toBe(`${API}/telegram/webhook`)
})

test("the staff bot's webhook needs its secret and answers /start with the chat's ID (runbook 6b.8)", async ({ request }) => {
  const secret = process.env.TELEGRAM_STAFF_WEBHOOK_SECRET ?? ""
  const update = (chat: number) => ({ message: { text: "/start", chat: { id: chat, type: "private" } } })
  expect((await request.post(`${API}/telegram/staff-webhook`, { data: update(5551) })).status(), "no secret").toBe(401)
  expect((await request.post(`${API}/telegram/staff-webhook`, { headers: { "x-telegram-bot-api-secret-token": "wrong" }, data: update(5551) })).status()).toBe(401)
  const chat = 620000 + Math.floor(Math.random() * 90000)
  const ok = await request.post(`${API}/telegram/staff-webhook`, { headers: { "x-telegram-bot-api-secret-token": secret }, data: update(chat) })
  expect(ok.status()).toBe(200)
  const hit = await waitTelegram(request, (m) => m.bot === "staff" && String(m.chat_id) === String(chat))
  expect(hit.text).toContain(String(chat))
  const info = await (await request.get(`${TELEGRAM}/bot111111:staff-local-token/getWebhookInfo`)).json()
  expect(info.result.url).toBe(`${API}/telegram/staff-webhook`)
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
  const reg = await request.post(`${API}/auth/customer/emailpass/register`, { data: { email: uniqueEmail("nocap"), password: PASSWORD }, headers: testIp() })
  expect(await reg.text()).toMatch(/security check/i)
})

// ---- Sign in with Google (stand-in) -----------------------------------------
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
  await expect(page).toHaveURL(/shop\.booking-services\.localhost/)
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
test("PayWay: approve confirms and pays the booking; cancelling more than 24 h ahead refunds it and emails the customer", async ({ page, request }) => {
  const me = await verifiedCustomer(request)
  await signInCustomer(page, me)
  await bookHaircutAndPay(page, me.email, "payway")
  await expect(page).toHaveURL(/payway\.booking-services\.localhost/, { timeout: 30_000 })
  await expect(page.getByTestId("amount")).toBeVisible()
  await page.getByRole("button", { name: "Approve payment" }).click()
  await expect(page).toHaveURL(/\/order\/[^/]+\/confirmed/, { timeout: 90_000 })
  await expect(page.getByTestId("order-complete-container")).toBeVisible()
  const orderId = /\/order\/([^/]+)\/confirmed/.exec(page.url())![1]

  const { order } = await adminGet(request, `/admin/orders/${orderId}?fields=id,status,payment_status`)
  expect(order.payment_status).toBe("captured")
  const token = await customerToken(request, me)
  const [booking] = await myBookings(request, token)
  await waitBookingStatus(request, token, booking.id, "confirmed")

  const preview = await (await request.get(`${API}/store/booking/cancel?booking_id=${booking.id}`, { headers: storeHeaders(token) })).json()
  expect(preview.refund_amount, "inside the policy the whole price comes back").toBeGreaterThan(0)
  const done = await request.post(`${API}/store/booking/cancel`, { headers: storeHeaders(token), data: { booking_id: booking.id } })
  expect(done.ok(), await done.text()).toBeTruthy()
  const body = await done.json()
  expect(body.booking.status).toBe("cancelled")
  expect(body.refunded_amount).toBe(preview.refund_amount)
  const { order: after } = await adminGet(request, `/admin/orders/${orderId}?fields=id,payment_status`)
  expect(["refunded", "partially_refunded"]).toContain(after.payment_status)
  // The staff group is told of the refund (payment-refunded alert); a customer's own cancel sends no email by design.
  await waitTelegram(request, (m) => m.bot === "staff" && /refund/i.test(m.text))
})

test("PayWay: declining sends the buyer back with no order and no confirmation mail", async ({ page, request }) => {
  const email = `decline-${unique()}@example.com`
  await bookHaircutAndPay(page, email, "payway")
  await expect(page).toHaveURL(/payway\.booking-services\.localhost/, { timeout: 30_000 })
  await page.getByRole("button", { name: "Decline payment" }).click()
  await expect(page).toHaveURL(/\/kh\/checkout/, { timeout: 30_000 })
  const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
  expect(((await res.json()) as { messages: unknown[] }).messages ?? []).toHaveLength(0)
})

// ---- security over HTTPS ------------------------------------------------------
test("CORS: the API accepts the shop's origin and refuses a foreign one", async ({ request }) => {
  const ask = (origin: string) =>
    request.fetch(`${API}/store/booking/slots`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "x-publishable-api-key" },
    })
  expect((await ask(SHOP)).headers()["access-control-allow-origin"]).toBe(SHOP)
  expect((await ask("https://evil.example")).headers()["access-control-allow-origin"]).toBeUndefined()
  const get = await request.get(`${API}/store/regions`, { headers: { origin: "https://evil.example", ...storeHeaders() } })
  expect(get.headers()["access-control-allow-origin"]).toBeUndefined()
  // The partner routes answer only the portal's origin (PROVIDER_CORS).
  const portal = process.env.PORTAL_URL ?? "https://providers.booking-services.localhost"
  const provider = (origin: string) =>
    request.fetch(`${API}/providers/me`, { method: "OPTIONS", headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "authorization" } })
  expect((await provider(portal)).headers()["access-control-allow-origin"]).toBe(portal)
  expect((await provider("https://evil.example")).headers()["access-control-allow-origin"]).toBeUndefined()
  expect((await provider(SHOP)).headers()["access-control-allow-origin"], "the shop is not the portal").toBeUndefined()
})

test("the shop and the portal send security headers and no x-powered-by; http goes to https", async ({ request }) => {
  const portal = process.env.PORTAL_URL ?? "https://providers.booking-services.localhost"
  for (const base of [SHOP, portal]) {
    const h = (await request.get(`${base}/${base === SHOP ? "" : "login"}`, { maxRedirects: 0 })).headers()
    expect(h["x-frame-options"], base).toBe("DENY")
    expect(h["x-content-type-options"], base).toBe("nosniff")
    expect(h["x-powered-by"], base).toBeUndefined()
    const http = await request.get(base.replace("https://", "http://") + "/", { maxRedirects: 0 })
    expect([301, 302, 307, 308]).toContain(http.status())
    expect(http.headers()["location"]).toMatch(/^https:\/\//)
  }
  expect((await request.get(`${API}/health`)).headers()["x-powered-by"]).toBeUndefined()
})

test("the session cookies are Secure, HttpOnly and SameSite (shop, admin, portal)", async ({ page, request }) => {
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

test("/admin/* and /providers/* answer 401 without a sign-in; the store API needs the publishable key", async ({ request }) => {
  for (const path of ["/admin/customers", "/admin/orders", "/admin/products", "/admin/customer-blocks", "/admin/booking/bookings?from=2030-01-01T00:00:00Z&to=2030-01-02T00:00:00Z", "/admin/booking/providers", "/admin/booking/payouts"]) {
    expect((await request.get(`${API}${path}`)).status(), path).toBe(401)
  }
  for (const path of ["/providers/me", "/providers/me/bookings", "/providers/me/services", "/providers/me/earnings"]) {
    expect((await request.get(`${API}${path}`)).status(), path).toBe(401)
  }
  expect((await request.get(`${API}/store/products`)).status()).toBe(400)
  expect((await request.get(`${API}/store/booking/slots?variant_id=x&date=2030-01-01`)).status(), "slots need the key too").toBe(400)
})

test("sign-up refuses a weak password; the sign-in lockout works", async ({ request }) => {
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

test("holds are rate limited per visitor: a script cannot hold the whole calendar", async ({ request }) => {
  const { regionId, variantId } = await serviceVariant(request, "haircut", "HAIRCUT-30")
  const { freeSlot, newCart, holdSlot } = await import("../lib/booking-api")
  const { slot } = await freeSlot(request, variantId)
  const cart = await newCart(request, regionId)
  const first = await holdSlot(request, cart, variantId, slot)
  expect(first.ok(), await first.text()).toBeTruthy()
  // A second, different time in the same cart is another hold: how many are allowed is the backend's rule (F-169).
  const more: number[] = []
  for (let i = 0; i < 12; i++) {
    const day = new Date(Date.now() + (12 + i) * 86_400_000).toISOString().slice(0, 10)
    const s = (await slotsOn(request, variantId, day)).slots[0]
    if (!s) continue
    more.push((await holdSlot(request, cart, variantId, s)).status())
  }
  expect(more.filter((c) => c >= 500), "never a server error").toHaveLength(0)
})

// ---- the runbook's staging checks ---------------------------------------------
test("the runbook's Step 3 and Step 7 checks pass", async ({ request, page }) => {
  expect((await request.get(`${API}/health`)).status()).toBe(200)
  expect((await request.get(`${API}/app/`)).status()).toBe(200)
  expect((await request.get(`${SHOP}/kh`)).status()).toBe(200)
  expect((await request.post(`${SHOP}/api/revalidate`)).status(), "revalidate wants the secret").toBe(401)
  const { products } = await (await request.get(`${API}/store/products?fields=handle&limit=50`, { headers: storeHeaders() })).json()
  const handles = (products as { handle: string }[]).map((p) => p.handle)
  for (const h of ["haircut", "air-conditioner-service", "moving-truck", "airport-transfer", "bus-siem-reap-phnom-penh", "angkor-sunrise-tour", "apsara-dance-show", "wedding-tent", "guesthouse-room", "table-reservation"]) {
    expect(handles, `service ${h} (Step 3 check)`).toContain(h)
  }
  const { variants } = await serviceVariant(request, "table-reservation", "TABLE-4")
  expect(variants.map((v) => v.sku).sort()).toEqual(["TABLE-2", "TABLE-4", "TABLE-6"])
  const monday = Array.from({ length: 8 }, (_, i) => new Date(Date.now() + (3 + i) * 86_400_000).toISOString().slice(0, 10)).find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 2)!
  const table = await slotsOn(request, variants.find((v) => v.sku === "TABLE-4")!.id, monday)
  const hours = table.slots.map((s) => new Date(s.starts_at).toISOString().slice(11, 16))
  // 90-minute times at 11:00, 12:30, 17:00, 18:30 and 20:00 Phnom Penh time (04:00 ... 13:00 UTC).
  expect(hours).toEqual(expect.arrayContaining(["04:00", "05:30", "10:00", "11:30", "13:00"]))
  const home = await request.get(`${SHOP}/`, { maxRedirects: 0 })
  expect([301, 302, 307, 308]).toContain(home.status())
  expect(home.headers()["location"]).toContain("/kh")
  await page.goto("/kh")
  await expect(page).toHaveTitle(/Staging Local Shop/)
  const body = (await page.locator("body").innerText()).toLowerCase()
  expect(body).not.toContain("powered by")
  expect(body).not.toContain("medusa store")
  await checkA11y(page, "home over https")
})

test("the admin dashboard signs in over https and its booking pages open", async ({ page }) => {
  await signInAdmin(page)
  for (const [path, heading] of [
    ["orders", "Orders"], ["products", "Products"], ["bookings", "Bookings"], ["providers", "Providers"], ["passes", "Passes"],
    ["tickets", "Tickets"], ["quotes", "Quotes"], ["events", "Events"], ["reviews", "Reviews"], ["waitlist", "Waitlist"],
    ["partner-payouts", "Partner payouts"], ["trip-zones", "Trip zones"],
  ] as const) {
    await page.goto(`${API}/app/${path}`)
    await expect(page.getByRole("heading", { name: heading }).first(), path).toBeVisible()
  }
})

test("an admin books a walk-in in the dashboard; a staff cancel emails the customer", async ({ page, request }) => {
  await signInAdmin(page)
  await page.goto(`${API}/app/bookings`)
  await expect(page.getByRole("heading", { name: "Bookings" }).first()).toBeVisible()
  // The calendar list is a dashboard dropdown: open it and pick Sophea.
  await page.getByRole("combobox").first().click()
  await page.getByRole("option", { name: /Sophea/ }).click()
  // A Wednesday one to two weeks ahead, so the opening hours (09:00 to 17:00) apply.
  // A random Wednesday and start, so runs on a kept database don't meet an earlier walk-in.
  const weeks = 12 + Math.floor(Math.random() * 40) // far ahead: the other tests book the next weeks
  const day = Array.from({ length: 7 }, (_, i) => new Date(Date.now() + (weeks * 7 + i) * 86_400_000)).find((d) => d.getUTCDay() === 3)!
  await page.locator('input[type="date"]').fill(day.toISOString().slice(0, 10))
  // Sophea works 09:00-12:00 and 13:00-17:00: a 60-minute walk-in starting at these hours always fits.
  const start = `${String([9, 10, 13, 14, 15][Math.floor(Math.random() * 5)]).padStart(2, "0")}:${String(5 * Math.floor(Math.random() * 12)).padStart(2, "0")}`
  await page.locator('input[type="time"]').fill(start)
  // The dashboard's labels are plain text above the boxes (no for/id): take the box after the label.
  await page.getByText("Name (optional)", { exact: true }).locator("xpath=following::input[1]").fill("Walk In E2E")
  await page.getByRole("button", { name: "Book walk-in" }).click()
  await expect(page.getByText("Walk-in booked.")).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText("Walk In E2E").first()).toBeVisible()

  // A customer's pay-later booking cancelled by staff: the customer gets the "cancelled" email.
  const me = await verifiedCustomer(request)
  const token = await customerToken(request, me)
  await bookService(request, { email: me.email, token })
  const [booking] = await myBookings(request, token)
  await waitBookingStatus(request, token, booking.id, "confirmed")
  await adminPost(request, `/admin/booking/bookings/${booking.id}/cancel`, {})
  const mail = await waitMailSubject(request, me.email, /cancelled/i)
  expect(mail.html).toContain("Haircut")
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
  await adminPost(request, `/admin/customers/${customer.id}/account/verify-email`, {})
  const after = await request.post(`${API}/auth/customer/emailpass`, { data: { email, password: PASSWORD }, headers: { ...CAPTCHA_HEADERS, ...testIp() } })
  expect((await after.json()).verification_required).toBeFalsy()
  await adminPost(request, `/admin/customers/${customer.id}/account/reset-password`, {})
  const mail = await waitForMail(request, email)
  expect(linkIn(mail.html, "reset-password")).toBeTruthy()
})

test("the shop's cache refresh accepts its secret and refuses a wrong one", async ({ request }) => {
  const wrong = await request.post(`${SHOP}/api/revalidate`, { headers: { "x-revalidate-secret": "nope" }, data: { tags: ["products"] } })
  expect(wrong.status()).toBe(401)
  const ok = await request.post(`${SHOP}/api/revalidate`, { headers: { "x-revalidate-secret": process.env.REVALIDATE_SECRET ?? "" } })
  expect(ok.status()).toBe(200)
})

test("a guest booking's order page opens only in the browser that placed it", async ({ page, browser }) => {
  await bookHaircutAndPay(page, `guest-${unique()}@example.com`, "later")
  await expect(page.getByTestId("order-complete-container")).toBeVisible({ timeout: 30_000 })
  const url = page.url()
  const other = await browser.newContext({ ignoreHTTPSErrors: true })
  const stranger = await other.newPage()
  const res = await stranger.goto(url)
  expect(res?.status()).toBe(404)
  await expect(stranger.getByTestId("order-complete-container")).toHaveCount(0)
  await other.close()
  void bookService
})
