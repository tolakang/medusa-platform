import { expect, test } from "@playwright/test"
import { expectNoHorizontalScroll } from "../lib/layout"
import { addTShirt } from "../lib/shop"

// The shop's pages must not scroll sideways (F-222): on a phone a wide row
// pushes the page past the screen. Runs in the desktop and the phone project.
test.describe("shop layout, no sideways scroll", () => {
  test("@smoke home, store, product, cart and checkout fit the screen", async ({ page }) => {
    await page.goto("/kh")
    await expect(page.getByTestId("nav-store-link")).toBeAttached()
    await expectNoHorizontalScroll(page, "home")

    await page.goto("/kh/store")
    await expect(page.getByTestId("nav-store-link")).toBeAttached()
    await page.waitForLoadState("networkidle")
    await expectNoHorizontalScroll(page, "store")

    await addTShirt(page)
    await expectNoHorizontalScroll(page, "product")

    await page.goto("/kh/cart")
    await expect(page.getByTestId("product-row")).toHaveCount(1)
    await expectNoHorizontalScroll(page, "cart")

    await page.getByTestId("checkout-button").click()
    await expect(page.getByTestId("shipping-first-name-input")).toBeVisible()
    await expectNoHorizontalScroll(page, "checkout")

    await page.goto("/kh/account")
    await expect(page.getByRole("heading").first()).toBeVisible()
    await expectNoHorizontalScroll(page, "account sign-in")
  })
})
