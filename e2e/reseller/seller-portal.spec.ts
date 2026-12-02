import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { PORTAL, acceptInvite, adminPost, uniqueEmail } from "../lib/portal"

// Seller portal (TASKS T-06c): the admin invites a seller (POST /admin/sellers
// returns the invite code, integration-tests/http/seller-auth.spec.ts); the
// seller sets a password with it and reaches the portal.
test("@smoke an invited seller sets a password and opens the portal", async ({ page, request }) => {
  const email = uniqueEmail("seller")
  const handle = `e2e-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
  const { invite_code } = await adminPost(request, "/admin/sellers", {
    handle,
    name: "E2E Shop",
    email,
  })

  await page.goto(`${PORTAL}/login`)
  await checkA11y(page, "seller sign-in")
  await page.getByRole("button", { name: "First time? Set your password" }).click()
  await acceptInvite(page, email, invite_code)
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
  await expect(page.locator("body")).not.toContainText("Sign in to manage your shop")
  await checkA11y(page, "seller portal")
})
