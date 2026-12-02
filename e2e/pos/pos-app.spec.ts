import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { PORTAL, acceptInvite, adminPost, uniqueEmail } from "../lib/portal"

// POS app (TASKS T-06c): the admin invites a cashier (POST /admin/pos/cashiers
// returns the invite code, integration-tests/http/pos-cashier.spec.ts); the
// cashier sets a password with it and reaches the till.
test("@smoke an invited cashier sets a password and opens the till", async ({ page, request }) => {
  const email = uniqueEmail("cashier")
  const { invite_code } = await adminPost(request, "/admin/pos/cashiers", {
    name: "E2E Cashier",
    email,
  })

  await page.goto(`${PORTAL}/login`)
  await checkA11y(page, "POS sign-in")
  await page.getByRole("button", { name: "First time? Set your password" }).click()
  await acceptInvite(page, email, invite_code)
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
  await expect(page.locator("body")).not.toContainText("Sign in to open the till")
  await checkA11y(page, "POS till")
})
