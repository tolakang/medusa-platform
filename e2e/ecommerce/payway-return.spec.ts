import { expect, test } from "@playwright/test"

// The page ABA PayWay sends the customer back to (TASKS F-145). A browser
// without the cart cookie (paid in another app or browser) is told at once,
// not after a minute of asking, and is told not to pay again.
test("@smoke the PayWay return page without a cart says so at once", async ({ page }) => {
  await page.goto("/kh/checkout/payway-return")
  await expect(page.getByTestId("payway-return-no-cart")).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText("do not pay again")).toBeVisible()
  await expect(page.getByRole("link", { name: "Back to cart" })).toBeVisible()
})
