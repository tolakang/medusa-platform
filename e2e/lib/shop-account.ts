import { expect, test, type APIRequestContext } from "@playwright/test"
import { API, PASSWORD, adminPost, uniqueEmail } from "./portal"
import { addTShirt, fillCambodianAddress, finishCheckout } from "./shop"

// Storefront journeys that need the ecommerce storefront's own account pages
// and checkout (TASKS F-143; audit B finding EB9): phone-only checkout
// in Cambodia, sign-up and sign-in, and who may open a guest order.
// Data: the stack's seeds; the test stack has no CAPTCHA and no email
// provider, so an account is verified by an admin (TASKS P1-26).

// PK: the seeded key on the local staging (scripts/staging-local.sh); the test stack sets pk_e2e_<category>.
const PK = () => process.env.PK ?? `pk_e2e_${(process.env.CATEGORY ?? "").replace(/-/g, "_")}`

// The local staging has CAPTCHA on (Turnstile stand-in): API calls to the
// guarded auth routes send a token it accepts. The test stack has CAPTCHA off.
export const CAPTCHA_HEADERS: Record<string, string> = process.env.E2E_TARGET === "staging-local" ? { "x-captcha-token": "e2e-token" } : {}

// Each auth call names its own address (the local staging's CLIENT_IP_HEADER=x-test-ip): the per-IP limits
// (sign-up, sign-in) would otherwise count every test as one visitor. The CI stack ignores the header.
export const testIp = () => ({ "x-test-ip": `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}` })

// A verified customer with a known password, created through the APIs: the
// register route, the store's customer route, then the admin's "mark email
// verified" (the same steps the storefront and an admin would take).
export async function verifiedCustomer(request: APIRequestContext) {
  const email = uniqueEmail("account")
  const headers = { "x-publishable-api-key": PK() }
  const reg = await request.post(`${API}/auth/customer/emailpass/register`, {
    data: { email, password: PASSWORD },
    headers: { ...CAPTCHA_HEADERS, ...testIp() },
  })
  expect(reg.ok(), `register: ${reg.status()}`).toBeTruthy()
  const { token } = await reg.json()
  const created = await request.post(`${API}/store/customers`, {
    data: { email, first_name: "E2E", last_name: "Account" },
    headers: { ...headers, authorization: `Bearer ${token}` },
  })
  expect(created.ok(), `customer: ${created.status()} ${await created.text()}`).toBeTruthy()
  const { customer } = await created.json()
  await adminPost(request, `/admin/customers/${customer.id}/account/verify-email`, {})
  return { email }
}

export function shopAccountJourneys() {
  test("@smoke a Cambodian guest checks out with a phone only", async ({ page }) => {
    await addTShirt(page)
    await page.goto("/kh/cart")
    await page.getByTestId("checkout-button").click()
    await fillCambodianAddress(page, null)
    await page.getByTestId("submit-address-button").click()
    await expect(page).toHaveURL(/step=delivery/)

    // Leave and come back through the cart (F-143): the address and the phone
    // are enough, so checkout opens at delivery, not at the address again.
    await page.goto("/kh/cart")
    await page.getByTestId("checkout-button").click()
    await expect(page).toHaveURL(/step=delivery/)
    await page.goto("/kh/checkout")
    await expect(page).toHaveURL(/step=delivery/)

    await finishCheckout(page)
    await expect(page.getByTestId("order-complete-container")).toContainText("Chamkar Mon")
  })

  test("@smoke a guest order opens only in the browser that placed it", async ({ page, browser }) => {
    await addTShirt(page)
    await page.goto("/kh/cart")
    await page.getByTestId("checkout-button").click()
    await fillCambodianAddress(page, "guest-access@example.com")
    await page.getByTestId("submit-address-button").click()
    await finishCheckout(page)
    await expect(page.getByTestId("order-complete-container")).toContainText("Chamkar Mon")
    const orderUrl = page.url()

    // Another browser with the same link sees nothing of the buyer's details.
    const other = await browser.newContext()
    const stranger = await other.newPage()
    const response = await stranger.goto(orderUrl)
    expect(response?.status()).toBe(404)
    await expect(stranger.getByTestId("order-complete-container")).toHaveCount(0)
    expect(await stranger.content()).not.toContain("Chamkar Mon")
    await other.close()
  })

  test("@smoke a visitor signs up, then a verified customer signs in", async ({ page, request }) => {
    // Sign-up asks for the email to be verified before anything else.
    await page.goto("/kh/account")
    await page.getByTestId("register-button").click()
    await expect(page.getByTestId("register-page")).toBeVisible()
    await page.getByTestId("first-name-input").fill("E2E")
    await page.getByTestId("last-name-input").fill("Signup")
    await page.getByTestId("email-input").fill(uniqueEmail("signup"))
    await page.getByTestId("phone-input").fill("012 345 678")
    await page.getByTestId("password-input").fill(PASSWORD)
    await page.getByTestId("register-button").click()
    await expect(page.getByTestId("verify-email-notice")).toBeVisible()

    // A wrong password is refused; the right one opens the account.
    const { email } = await verifiedCustomer(request)
    await page.goto("/kh/account")
    await page.getByTestId("email-input").fill(email)
    await page.getByTestId("password-input").fill("not-the-password-1")
    await page.getByTestId("sign-in-button").click()
    await expect(page.getByTestId("login-error-message")).toBeVisible()
    await page.getByTestId("password-input").fill(PASSWORD)
    await page.getByTestId("sign-in-button").click()
    // account-page also wraps the sign-in form: the overview proves the sign-in.
    await expect(page.getByTestId("welcome-message")).toBeAttached()
  })
}
