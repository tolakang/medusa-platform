import { expect, test, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { PASSWORD, PORTAL, acceptInvite, adminPost, uniqueEmail } from "../lib/portal"

// The seller portal's pages as a seller sees them (F-221): the shop link of a
// seller without a domain, product choice, settings, and on every page an
// accessibility scan and no sideways scroll (desktop and phone projects).
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

async function signedInSeller(page: Page, request: Parameters<typeof adminPost>[0]) {
  const handle = `e2e-${unique()}`
  const email = uniqueEmail("seller")
  const { invite_code } = await adminPost(request, "/admin/sellers", { handle, name: `E2E ${handle}`, email, status: "active" })
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "First time? Set your password" }).click()
  await acceptInvite(page, email, invite_code)
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
  return { handle, email }
}

test.describe("seller portal pages", () => {
  test("@smoke switching to first-time setup moves focus to the email field", async ({ page }) => {
    await page.goto(`${PORTAL}/login`)
    await expectNoHorizontalScroll(page, "sign-in")
    await page.getByRole("button", { name: "First time? Set your password" }).click()
    await expect(page.locator('input[name="email"]')).toBeFocused()
    await expect(page.getByLabel("Invite code")).toBeVisible()
    await checkA11y(page, "seller first-time setup")
    await expectNoHorizontalScroll(page, "seller first-time setup")
  })

  test("@smoke a seller without a domain gets the shop's own link to share", async ({ page, request }) => {
    const seller = await signedInSeller(page, request)
    await page.goto(`${PORTAL}/`)
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeAttached()
    const link = page.getByRole("link", { name: "Open my shop" })
    await expect(link).toHaveAttribute("href", `${process.env.STOREFRONT_URL ?? "http://localhost:8000"}/api/seller/${seller.handle}`)
    await checkA11y(page, "seller overview")
    await expectNoHorizontalScroll(page, "seller overview")
  })

  test("a seller picks products, reads sales and commissions, and saves settings", async ({ page, request }) => {
    await signedInSeller(page, request)

    await page.goto(`${PORTAL}/products`)
    await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeAttached()
    await page.getByLabel(/Medusa T-Shirt/).check()
    await page.getByRole("button", { name: "Save" }).click()
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible()
    await page.reload()
    await expect(page.getByLabel(/Medusa T-Shirt/)).toBeChecked()
    await checkA11y(page, "seller products")
    await expectNoHorizontalScroll(page, "seller products")

    await page.goto(`${PORTAL}/sales`)
    await expect(page.getByRole("heading", { level: 1, name: "Sales" })).toBeAttached()
    await expect(page.getByText("No orders in your shop yet.")).toBeVisible()
    await checkA11y(page, "seller sales")
    await expectNoHorizontalScroll(page, "seller sales")

    await page.goto(`${PORTAL}/commissions`)
    await expect(page.getByRole("heading", { level: 1, name: "Commissions" })).toBeAttached()
    await expect(page.getByText("No commissions here yet.")).toBeVisible()
    await checkA11y(page, "seller commissions")
    await expectNoHorizontalScroll(page, "seller commissions")

    await page.goto(`${PORTAL}/settings`)
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeAttached()
    await page.getByLabel("Phone").fill("012 345 678")
    // By field name: the hints ("Such as ABA Bank.", "…the bank, account name
    // or account number") are part of the labels, so label text is ambiguous.
    // A payout account change needs the seller's password.
    await page.locator('input[name="payout_bank_name"]').fill("ABA Bank")
    await page.locator('input[name="payout_account_name"]').fill("E2E Seller")
    await page.locator('input[name="payout_account_number"]').fill("000 123 456")
    await page.locator('input[name="current_password"]').first().fill(PASSWORD)
    await page.getByRole("button", { name: "Save", exact: true }).click()
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible()
    await expect(page.getByLabel("Phone")).toHaveValue("+855 12 345 678")
    await checkA11y(page, "seller settings")
    await expectNoHorizontalScroll(page, "seller settings")
  })
})
