import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"

// wholesale (B2B starter) storefront (TASKS T-06b). The shop needs a
// signed-in buyer who is a company employee, so each test makes one through
// the API first (as scripts/test/smoke/wholesale.mjs and
// backend/integration-tests/utils/b2b.ts): register, admin creates the
// company and adds the employee. Then in the browser: sign in → quick order
// by SKU (seed-initial-data's webcam) → request a quote.

const API = process.env.ADMIN_URL ?? "http://backend:9000"
const PK = "pk_e2e_wholesale"

async function makeBuyer(request: import("@playwright/test").APIRequestContext) {
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@b2b.test`
  const password = "e2e-password"
  const post = async (path: string, data: object, headers: Record<string, string> = {}) => {
    const res = await request.post(API + path, { data, headers })
    expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
    return res.json()
  }
  const { token: reg } = await post("/auth/customer/emailpass/register", { email, password })
  const { customer } = await post(
    "/store/customers",
    { email, first_name: "E2E", last_name: "Buyer" },
    { authorization: `Bearer ${reg}`, "x-publishable-api-key": PK },
  )
  const { token: adminToken } = await post("/auth/user/emailpass", {
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  })
  const admin = { authorization: `Bearer ${adminToken}` }
  const {
    companies: [company],
  } = await post("/admin/companies", { name: "E2E Trading", email, currency_code: "eur" }, admin)
  await post(`/admin/companies/${company.id}/employees`, { customer_id: customer.id }, admin)
  return { email, password }
}

test("@smoke a guest is asked to sign in", async ({ page }) => {
  await page.goto("/de")
  await expect(page.getByTestId("login-page")).toBeVisible()
  await checkA11y(page, "sign-in")
})

test("@smoke a buyer quick-orders by SKU and requests a quote", async ({ page, request }) => {
  const buyer = await makeBuyer(request)

  await page.goto("/de/account")
  await page.getByTestId("email-input").fill(buyer.email)
  await page.getByTestId("password-input").fill(buyer.password)
  await page.getByTestId("sign-in-button").click()
  await expect(page.getByTestId("login-page")).toHaveCount(0)

  await page.goto("/de/account/quick-order")
  await page.getByTestId("quick-order-input").fill("WEBCAM-BLACK, 3")
  await checkA11y(page, "quick order")
  await page.getByTestId("quick-order-submit").click()
  await expect(page.getByTestId("quick-order-added")).toBeVisible()

  await page.goto("/de/cart")
  await expect(page.getByRole("heading", { name: "You have 3 items in your cart" })).toBeVisible()
  await page.getByRole("button", { name: "Request Quote" }).click()
  await page.getByTestId("quote-note-input").fill("E2E: price for 3 webcams")
  await page.getByRole("button", { name: "Submit" }).click()
  await expect(page).toHaveURL(/\/account\/quotes\/details\//, { timeout: 30_000 })
  await checkA11y(page, "quote")
})

// Password reset (TASKS F-120): the pages open signed out (the shop's sign-in
// gate lets them through), the backend stores the reset email (notification
// local in the test stack: no Resend key), and its link sets a new password
// once. The link is read through the admin's GET /admin/notifications.
test("a buyer resets a forgotten password through the emailed link", async ({ page, request }) => {
  const buyer = await makeBuyer(request)

  await page.goto("/de/account")
  await page.getByTestId("forgot-password-link").click()
  await expect(page).toHaveURL(/\/de\/forgot-password$/)
  await checkA11y(page, "forgot password")
  await page.getByTestId("forgot-password-email-input").fill(buyer.email)
  await page.getByTestId("forgot-password-submit").click()
  await expect(page.getByTestId("forgot-password-sent")).toBeVisible()

  const { token: adminToken } = await (
    await request.post(API + "/auth/user/emailpass", {
      data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
    })
  ).json()
  let link: URL | null = null
  for (let i = 0; i < 40 && !link; i++) {
    const res = await request.get(
      `${API}/admin/notifications?to=${encodeURIComponent(buyer.email)}&channel=email&fields=id,data,template`,
      { headers: { authorization: `Bearer ${adminToken}` } },
    )
    const { notifications } = await res.json()
    const url = notifications?.find((n: { template: string }) => n.template === "auth-password-reset")?.data?.url
    if (url) link = new URL(url)
    else await page.waitForTimeout(250)
  }
  expect(link, "reset email stored").not.toBeNull()

  const resetPath = `/de/reset-password${link!.search}`
  await page.goto(resetPath)
  await expect(page.getByTestId("reset-password-page")).toBeVisible()
  await checkA11y(page, "reset password")
  const newPassword = "e2e-new-password-2"
  await page.getByTestId("reset-password-input").fill(newPassword)
  await page.getByTestId("reset-password-confirm-input").fill(newPassword)
  await page.getByTestId("reset-password-submit").click()
  await expect(page.getByTestId("reset-password-done")).toBeVisible()

  // The new password signs in.
  await page.goto("/de/account")
  await page.getByTestId("email-input").fill(buyer.email)
  await page.getByTestId("password-input").fill(newPassword)
  await page.getByTestId("sign-in-button").click()
  await expect(page.getByTestId("login-page")).toHaveCount(0)

  // The same link works only once.
  await page.context().clearCookies()
  await page.goto(resetPath)
  await page.getByTestId("reset-password-input").fill("e2e-third-password-3")
  await page.getByTestId("reset-password-confirm-input").fill("e2e-third-password-3")
  await page.getByTestId("reset-password-submit").click()
  await expect(page.getByTestId("reset-password-error")).toBeVisible()
})
