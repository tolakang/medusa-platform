import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { PASSWORD, PORTAL, uniqueEmail } from "../lib/portal"

// Vendor portal (TASKS T-06c): a new vendor opens a shop. The portal then
// asks them to confirm their email (review 2, A3), so the journey ends at
// that message; signing in after the emailed link is covered by
// integration-tests/http/vendor-auth.spec.ts.
test("@smoke a new vendor opens a shop and is asked to confirm the email", async ({ page }) => {
  const email = uniqueEmail("vendor")
  await page.goto(`${PORTAL}/login`)
  await checkA11y(page, "vendor sign-in")
  await page.getByRole("button", { name: "New vendor? Open a shop" }).click()
  await page
    .locator('input[name="name"]')
    .fill(`E2E Crafts ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`)
  await page.locator('input[name="first_name"]').fill("E2E")
  await page.locator('input[name="last_name"]').fill("Vendor")
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.locator('input[name="confirm"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Create shop" }).click()
  await expect(page.getByText(`We emailed a link to ${email}`)).toBeVisible({ timeout: 30_000 })
  await checkA11y(page, "vendor sign-up sent")
})
