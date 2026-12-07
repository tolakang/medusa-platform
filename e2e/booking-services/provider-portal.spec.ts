import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { PORTAL, acceptInvite, adminPost, uniqueEmail } from "../lib/portal"

// Provider portal (TASKS T-06c): the admin invites a provider
// (POST /admin/booking/providers returns provider.invite_code,
// integration-tests/http/booking-providers.spec.ts); the provider sets a
// password with it; like a vendor, the portal then asks them to confirm the
// email (sign-in after the link: booking-provider-self-service.spec.ts).
test("@smoke an invited provider sets a password and is asked to confirm the email", async ({
  page,
  request,
}) => {
  const email = uniqueEmail("provider")
  const { provider } = await adminPost(request, "/admin/booking/providers", {
    name: `E2E Provider ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    email,
  })

  await page.goto(`${PORTAL}/login`)
  await checkA11y(page, "provider sign-in")
  await page
    .getByRole("tab", { name: "I have an invite code" })
    .or(page.getByRole("button", { name: "I have an invite code" }))
    .first()
    .click()
  await acceptInvite(page, email, provider.invite_code)
  await expect(page.getByText(`We emailed a link to ${email}`)).toBeVisible({ timeout: 30_000 })
  await checkA11y(page, "provider invite sent")
})

// The portal's sign-in page fits a phone (F-183).
test("@smoke the provider sign-in page never scrolls sideways", async ({ page }) => {
  await page.goto(`${PORTAL}/login`)
  await expectNoHorizontalScroll(page, "provider sign-in")
})
