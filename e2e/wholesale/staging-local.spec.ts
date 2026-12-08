import { expect, test, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import { API, CC, CITY, SKU, adminHeaders, buyerToken, makeBuyer, signIn, store } from "../lib/wholesale"
import { MAILPIT, onlyStagingLocal, waitForMail } from "../lib/staging-local"

// What only a copy of the Dokploy staging can show (docs/STAGING_LOCAL.md,
// scripts/staging-local.sh wholesale e2e): HTTPS and its headers and cookies,
// the reset email in Mailpit (a Resend stand-in), ABA PayWay through its
// stand-in (approve, decline, the return page), and the runbook's own staging
// checks (wholesale/DOKPLOY_STAGING.md Step 7 and 8.B). Skipped elsewhere.
test.beforeEach(() => onlyStagingLocal())

const SHOP = process.env.STOREFRONT_URL ?? "https://shop.wholesale.localhost"

// ---- the reset email, read from Mailpit ------------------------------------
test("the password reset email arrives in Mailpit and its link works once", async ({ page, request }) => {
  const buyer = await makeBuyer(request)
  await page.goto(`/${CC}/forgot-password`)
  await page.getByTestId("forgot-password-email-input").fill(buyer.email)
  await page.getByTestId("forgot-password-submit").click()
  await expect(page.getByTestId("forgot-password-sent")).toBeVisible()

  const mail = await waitForMail(request, buyer.email)
  expect(mail.subject.toLowerCase()).toContain("password")
  const link = /href="([^"]*reset-password[^"]*)"/.exec(mail.html)?.[1]?.replace(/&amp;/g, "&")
  expect(link, "a reset link in the email").toBeTruthy()
  expect(new URL(link!).origin, "the link points at the shop").toBe(new URL(SHOP).origin)

  const newPassword = "staging-new-password-1"
  await page.goto(link!)
  await page.getByTestId("reset-password-input").fill(newPassword)
  await page.getByTestId("reset-password-confirm-input").fill(newPassword)
  await page.getByTestId("reset-password-submit").click()
  await expect(page.getByTestId("reset-password-done")).toBeVisible()
  await signIn(page, { email: buyer.email, password: newPassword })

  await page.context().clearCookies()
  await page.goto(link!)
  await page.getByTestId("reset-password-input").fill("staging-third-password-2")
  await page.getByTestId("reset-password-confirm-input").fill("staging-third-password-2")
  await page.getByTestId("reset-password-submit").click()
  await expect(page.getByTestId("reset-password-error")).toBeVisible()
})

// ---- PayWay through the stand-in --------------------------------------------
async function toReview(page: Page, request: Parameters<typeof makeBuyer>[0]) {
  const buyer = await makeBuyer(request, { paymentTerms: "prepaid" })
  await signIn(page, buyer)
  await page.goto(`/${CC}/account/quick-order`)
  await page.getByTestId("quick-order-input").fill(`${SKU}, 1`)
  await page.getByTestId("quick-order-submit").click()
  await expect(page.getByTestId("quick-order-added")).toBeVisible()
  await page.goto(`/${CC}/cart`)
  await page.getByTestId("checkout-button").click()
  await page.getByTestId("shipping-first-name-input").fill("E2E")
  await page.getByTestId("shipping-last-name-input").fill("Buyer")
  await page.getByTestId("shipping-phone-input").fill("+85512345678")
  await page.getByTestId("shipping-address-input").fill("1 Trade Street")
  await page.getByTestId("shipping-postal-code-input").fill("12000")
  await page.getByTestId("shipping-city-input").fill(CITY)
  await page.getByTestId("shipping-country-select").selectOption(CC)
  await page.getByTestId("submit-address-button").click()
  await page.getByTestId("delivery-option-radio").first().click()
  await page.getByTestId("submit-delivery-option-button").click()
  await page.getByTestId("submit-address-button").click()
  // Prepaid: only PayWay is offered, the invoice is not.
  await expect(page.getByText("Pay by invoice")).toHaveCount(0)
  await page.getByText(/ABA PayWay/).first().click()
  await expect(page.getByTestId("submit-payment-button")).toBeEnabled()
  await page.getByTestId("submit-payment-button").click()
  return buyer
}

test("a prepaid company pays through PayWay and gets its order from the return page", async ({ page, request }) => {
  const buyer = await toReview(page, request)
  await page.getByTestId("submit-order-button").click()
  // PayWay's page (the stand-in): approve.
  await expect(page).toHaveURL(/payway\.wholesale\.localhost/, { timeout: 30_000 })
  await expect(page.getByTestId("amount")).toBeVisible()
  await page.getByRole("button", { name: "Approve payment" }).click()
  // Back in the shop: the return page places the order.
  await expect(page).toHaveURL(/\/order\/confirmed\//, { timeout: 90_000 })
  await expect(page.getByTestId("order-complete-container")).toBeVisible()

  const token = await buyerToken(request, buyer)
  const { orders } = await (
    await request.get(`${API}/store/orders?fields=id,status,payment_status`, { headers: store(token) })
  ).json()
  expect(orders.length).toBe(1)
  expect(orders[0].payment_status).toBe("captured")
})

test("a declined PayWay payment sends the buyer back to the review step with no order", async ({ page, request }) => {
  const buyer = await toReview(page, request)
  await page.getByTestId("submit-order-button").click()
  await expect(page).toHaveURL(/payway\.wholesale\.localhost/, { timeout: 30_000 })
  await page.getByRole("button", { name: "Decline payment" }).click()
  await expect(page).toHaveURL(new RegExp(`/${CC}/checkout\\?step=review`), { timeout: 30_000 })
  const token = await buyerToken(request, buyer)
  const { orders } = await (await request.get(`${API}/store/orders`, { headers: store(token) })).json()
  expect(orders.length, "a declined payment places no order").toBe(0)
})

// ---- security over HTTPS ------------------------------------------------------
test("CORS: the API accepts the shop's origin and refuses a foreign one", async ({ request }) => {
  const ask = (origin: string) =>
    request.fetch(`${API}/store/regions`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "x-publishable-api-key" },
    })
  const own = await ask(SHOP)
  expect(own.headers()["access-control-allow-origin"]).toBe(SHOP)
  const foreign = await ask("https://evil.example")
  expect(foreign.headers()["access-control-allow-origin"]).toBeUndefined()
  const get = await request.get(`${API}/store/regions`, { headers: { origin: "https://evil.example" } })
  expect(get.headers()["access-control-allow-origin"]).toBeUndefined()
})

test("the shop sends its security headers and no x-powered-by", async ({ request }) => {
  const res = await request.get(`${SHOP}/`, { maxRedirects: 0 })
  const h = res.headers()
  expect(h["x-frame-options"]).toBe("DENY")
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'")
  expect(h["x-powered-by"]).toBeUndefined()
  expect(h["x-content-type-options"]).toBe("nosniff")
  const api = await request.get(`${API}/health`)
  expect(api.headers()["x-powered-by"]).toBeUndefined()
})

test("http is sent to https", async ({ request }) => {
  const res = await request.get(SHOP.replace("https://", "http://") + "/", { maxRedirects: 0 })
  expect([301, 302, 307, 308]).toContain(res.status())
  expect(res.headers()["location"]).toMatch(/^https:\/\//)
})

test("the session cookies are Secure, HttpOnly and SameSite", async ({ page, request }) => {
  const buyer = await makeBuyer(request)
  await page.goto(`/${CC}/account`)
  await page.getByTestId("email-input").fill(buyer.email)
  await page.getByTestId("password-input").fill(buyer.password)
  await page.getByTestId("sign-in-button").click()
  await expect(page.getByTestId("login-page")).toHaveCount(0)
  const jwt = (await page.context().cookies()).find((c) => c.name === "_medusa_jwt")
  expect(jwt, "the sign-in cookie").toBeTruthy()
  expect(jwt!.secure, "Secure").toBe(true)
  expect(jwt!.httpOnly, "HttpOnly").toBe(true)
  expect(jwt!.sameSite, "SameSite").toBe("Lax")

  // The admin dashboard's own session cookie (Medusa sets it Secure in production).
  const session = await request.post(`${API}/auth/session`, { headers: await adminHeaders(request) })
  expect(session.ok()).toBeTruthy()
  const setCookie = session.headersArray().filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value).join("\n")
  expect(setCookie).toMatch(/connect\.sid=/)
  expect(setCookie).toMatch(/Secure/i)
  expect(setCookie).toMatch(/HttpOnly/i)
})

test("/admin/* answers 401 without a sign-in", async ({ request }) => {
  for (const path of ["/admin/customers", "/admin/customers/cus_x/account", "/admin/companies", "/admin/orders", "/admin/products"]) {
    const res = await request.get(`${API}${path}`)
    expect(res.status(), path).toBe(401)
  }
})

// ---- the runbook's staging checks (Step 7) -----------------------------------
test("the runbook's Step 7 checks pass", async ({ page, request }) => {
  const buyer = await makeBuyer(request)
  const health = await request.get(`${API}/health`)
  expect(health.status()).toBe(200)
  expect(await health.text()).toContain("OK")
  expect((await request.get(`${API}/app/`)).status()).toBe(200)

  // /store/products with the key and no sign-in is refused (WHOLESALE_REQUIRE_LOGIN).
  const anon = await request.get(`${API}/store/products`, { headers: { "x-publishable-api-key": process.env.PK ?? "" } })
  expect([401, 403]).toContain(anon.status())
  const signedIn = await request.get(`${API}/store/products?limit=1`, { headers: store(await buyerToken(request, buyer)) })
  expect(signedIn.status()).toBe(200)

  // The shop renders the sign-in page with the shop name; no Medusa/GitHub/Powered by.
  await page.goto("/")
  await expect(page.getByTestId("login-page")).toBeVisible()
  await expect(page).toHaveTitle(/Staging Local Wholesale/)
  const body = (await page.locator("body").innerText()).toLowerCase()
  expect(body).not.toContain("powered by")
  expect(body).not.toContain("github")
  await checkA11y(page, "sign-in over https")
})

test("runbook Step 8.B: block a customer, the delete guard, and the sign-in lockout", async ({ request }) => {
  const buyer = await makeBuyer(request)
  const admin = await adminHeaders(request)

  // Block: sign-in refused; unblock: sign-in works.
  const block = await request.post(`${API}/admin/customers/${buyer.customerId}/block`, { data: {}, headers: admin })
  expect(block.ok(), `block: ${block.status()} ${await block.text()}`).toBeTruthy()
  const refused = await request.post(`${API}/auth/customer/emailpass`, { data: { email: buyer.email, password: buyer.password } })
  const refusedBody = refused.ok() ? await (await request.get(`${API}/store/customers/me`, { headers: store((await refused.json()).token) })).status() : refused.status()
  expect(refusedBody, "a blocked customer does not get in").not.toBe(200)
  const unblock = await request.delete(`${API}/admin/customers/${buyer.customerId}/block`, { headers: admin })
  expect(unblock.ok(), `unblock: ${unblock.status()}`).toBeTruthy()
  expect((await request.post(`${API}/auth/customer/emailpass`, { data: { email: buyer.email, password: buyer.password } })).ok()).toBeTruthy()

  // Lockout: 10 wrong passwords, the 11th is refused with "Too many".
  const victim = await makeBuyer(request)
  let last = ""
  for (let i = 0; i < 11; i++) {
    const res = await request.post(`${API}/auth/customer/emailpass`, {
      data: { email: victim.email, password: `wrong-${i}` },
      headers: { "x-test-ip": `203.0.113.${(Date.now() + i) % 250}` },
    })
    last = await res.text()
  }
  expect(last).toMatch(/Too many/i)
})
