import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"

// Storefront journeys shared by the shop categories (TASKS T-05, T-06):
// ecommerce, pos, reseller and marketplace run the same Medusa starter
// storefront with the Cambodian address picker. Data: the stack's seeds
// (Cambodia shop + demo catalog, scripts/test/lib/stack.sh).
export function shopJourneys() {
  test("@smoke home page loads with the shop's navigation", async ({ page }) => {
    await page.goto("/kh")
    await expect(page.getByTestId("nav-store-link")).toBeVisible()
    await checkA11y(page, "home")
  })

  test("@smoke a guest buys a T-shirt with a Cambodian address", async ({ page }) => {
    // Product page: pick L / White and add it.
    await page.goto("/kh/products/t-shirt")
    const product = page.getByTestId("product-container")
    await expect(product.getByTestId("product-title")).toHaveText("Medusa T-Shirt")
    await checkA11y(page, "product")
    await product.getByTestId("option-button").filter({ hasText: /^L$/ }).first().click()
    await product
      .getByTestId("option-button")
      .filter({ hasText: /^White$/ })
      .first()
      .click()
    await product.getByTestId("add-product-button").click()
    await expect(page.getByTestId("add-to-cart-error")).toHaveCount(0)
    // The add runs as a server action; wait until the cart count shows it.
    // On a phone the header shows the cart as a link too.
    await expect(page.getByText(/Cart \(1\)/).first()).toBeAttached()

    // Cart → checkout.
    await page.goto("/kh/cart")
    await expect(page.getByTestId("product-row")).toHaveCount(1)
    await page.getByTestId("checkout-button").click()

    // Address: the Cambodian picker fills the postal code from the khan.
    await page.getByTestId("shipping-first-name-input").fill("E2E")
    await page.getByTestId("shipping-last-name-input").fill("Shopper")
    await page.getByTestId("shipping-address-input").fill("#111, St 310")
    await page.getByTestId("shipping-province-input").fill("Phnom Penh")
    await page
      .getByRole("option", { name: /Phnom Penh/ })
      .first()
      .click()
    await page.getByTestId("shipping-city-input").fill("Chamkar Mon")
    await page
      .getByRole("option", { name: /Chamkar Mon/ })
      .first()
      .click()
    await expect(page.getByTestId("shipping-postal-code-input")).toHaveValue("120100")
    await page.getByTestId("shipping-email-input").fill("e2e@example.com")
    await page.getByTestId("shipping-phone-input").fill("012 345 678")
    await checkA11y(page, "checkout address")
    await page.getByTestId("submit-address-button").click()

    // Delivery.
    await page
      .getByTestId("delivery-option-radio")
      .filter({ hasText: "Phnom Penh Delivery" })
      .click()
    await page.getByTestId("submit-delivery-option-button").click()

    // Payment: pay later (the system provider).
    await page.getByText("Pay later (cash or bank transfer)").click()
    await page.getByTestId("submit-payment-button").click()

    // Place the order.
    await page.getByTestId("submit-order-button").click()
    await expect(page.getByTestId("order-complete-container")).toBeVisible({ timeout: 30_000 })
    await expect(
      page.getByTestId("order-complete-container").getByText("Thank you!").first(),
    ).toBeVisible()
    await checkA11y(page, "order confirmation")
  })
}
