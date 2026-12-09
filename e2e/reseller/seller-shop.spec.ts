import { expect, test, type Page } from "@playwright/test"
import { expectNoHorizontalScroll } from "../lib/layout"
import { PORTAL, acceptInvite, adminPost, uniqueEmail } from "../lib/portal"
import { isStagingLocal } from "../lib/staging-local"
import { addTShirt, fillCambodianAddress, finishCheckout } from "../lib/shop"

// A seller's link and an order credited to that seller (F-220, plan §9.5).
// The test stack runs the storefront with SELLER_RESOLVE_MODE=path, so
// /api/seller/<handle> picks the seller for a browser; the order's channel
// comes from the cart, and the seller's portal shows the sale and its
// commission.
const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

// The shop invites a seller (the admin screen sends status active; the API
// default is pending); the seller sets a password, picks the T-shirt in
// the portal's Products page and ends up signed in on `page`.
async function invitedSellerSelling(page: Page, request: Parameters<typeof adminPost>[0], name: string) {
  const handle = `e2e-${unique()}`
  const email = uniqueEmail("seller")
  const { invite_code } = await adminPost(request, "/admin/sellers", { handle, name, email, status: "active" })
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "First time? Set your password" }).click()
  await acceptInvite(page, email, invite_code)
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
  await page.goto(`${PORTAL}/products`)
  await page.getByLabel(/Medusa T-Shirt/).check()
  await page.getByRole("button", { name: "Save" }).click()
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible()
  return { handle, email }
}

test.describe("seller link (path mode)", () => {
  // The local staging runs the shop in domain mode (seller hosts, staging-local.spec.ts).
  test.skip(isStagingLocal, "path mode runs on the CI stack; the local staging uses seller hosts")
  test("@smoke a seller's link shows their shop; the order is credited to them", async ({ page, request }) => {
    const name = `E2E Shop ${unique()}`
    const seller = await invitedSellerSelling(page, request, name)

    // The seller's link: their shop name, and links that name this host.
    await page.goto(`/api/seller/${seller.handle}`)
    await expect(page).toHaveURL(/\/kh\/?$/)
    await expect(page.getByText(name).first()).toBeVisible()
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /^http:\/\/localhost:8000\/kh\/?$/)
    await expectNoHorizontalScroll(page, "seller shop home")

    await addTShirt(page)
    await page.goto("/kh/cart")
    await page.getByTestId("checkout-button").click()
    await fillCambodianAddress(page, "seller-buyer@example.com")
    await page.getByTestId("submit-address-button").click()
    await finishCheckout(page)
    const orderNumber = (await page.getByTestId("order-id").first().innerText()).trim()
    await expectNoHorizontalScroll(page, "order confirmation")

    // The seller's portal: the sale, and a commission for it (the order.placed
    // subscriber runs after the order, so ask again for a few seconds).
    await page.goto(`${PORTAL}/sales`)
    await expect(async () => {
      await page.reload()
      const sale = page.getByText(`#${orderNumber}`).filter({ visible: true }).first()
      await expect(sale).toBeVisible({ timeout: 2_000 })
      await expect(page.getByText(/Your commission:|Waiting/).filter({ visible: true }).first()).toBeVisible({
        timeout: 2_000,
      })
      await expect(page.getByText("None (your shop wasn't active then)")).toHaveCount(0)
    }).toPass({ timeout: 30_000 })
    await page.goto(`${PORTAL}/commissions`)
    await expect(page.getByRole("row", { name: /Waiting/ }).first()).toBeVisible()
  })

  test("another seller's link starts a new cart; the same link keeps it", async ({ page, request }) => {
    const first = await invitedSellerSelling(page, request, `E2E First ${unique()}`)
    const second = `e2e-${unique()}`
    await adminPost(request, "/admin/sellers", { handle: second, name: `Shop ${second}`, email: uniqueEmail("seller"), status: "active" })

    await page.goto(`/api/seller/${first.handle}`)
    await addTShirt(page)

    // The same seller's link again: the cart stays.
    await page.goto(`/api/seller/${first.handle}`)
    await expect(page.getByText(/Cart \(1\)/).first()).toBeAttached()

    // Another seller's link: the cart goes, so its order can't be credited to
    // the first seller (the order follows the cart's channel, not the cookie).
    await page.goto(`/api/seller/${second}`)
    await expect(page.getByText(/Cart \(0\)/).first()).toBeAttached()
    await expect(page.getByText(/Cart \(1\)/)).toHaveCount(0)
  })
})
