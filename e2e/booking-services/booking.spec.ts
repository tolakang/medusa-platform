import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { adminJourneys } from "../lib/admin"

// booking-services storefront (TASKS T-06b). Data: the stack's seeds,
// including seed-booking-demo (Haircut, kind A appointment, 30 / 60 min).
// The picker holds a slot and adds it to the cart (POST /store/booking/cart);
// services need no shipping, so checkout asks for the contact only.

test("@smoke home page lists the booking kinds", async ({ page }) => {
  await page.goto("/kh")
  await expect(page.getByRole("link", { name: /Appointments/ }).first()).toBeVisible()
  await checkA11y(page, "home")
})

test("@smoke a guest books a haircut and gets a confirmation", async ({ page }) => {
  await page.goto("/kh/products/haircut")
  const picker = page.getByTestId("booking-picker")
  await expect(picker).toBeVisible()
  await picker.getByTestId("booking-length").filter({ hasText: "30 min" }).click()

  // First free slot; move to the next day while the shown day has none.
  const slot = picker.getByTestId("booking-slot").first()
  for (let i = 0; i < 7 && !(await slot.isVisible().catch(() => false)); i++) {
    const next = picker.getByTestId("booking-next-day")
    if (await next.isVisible().catch(() => false)) await next.click()
    else await page.waitForTimeout(1000)
  }
  await slot.click()
  await checkA11y(page, "service")
  await picker.getByTestId("booking-submit").click()

  await expect(page).toHaveURL(/\/kh\/cart/)
  await expect(page.getByTestId("product-row")).toHaveCount(1)
  await page.getByTestId("checkout-button").click()

  const contact = page.getByTestId("service-contact-form")
  await contact.locator('input[name="first_name"]').fill("E2E")
  await contact.locator('input[name="last_name"]').fill("Client")
  await contact.locator('input[name="email"]').fill("e2e-booking@example.com")
  await contact.locator('input[name="phone"]').fill("012 345 678")
  await checkA11y(page, "checkout contact")
  await page.getByTestId("submit-contact-button").click()

  await page.getByText("Pay later (cash or bank transfer)").click()
  await page.getByTestId("submit-payment-button").click()
  await page.getByTestId("submit-order-button").click()
  await expect(page.getByTestId("order-complete-container")).toBeVisible({ timeout: 30_000 })
  await expect(
    page
      .getByTestId("order-complete-container")
      .getByText(/Haircut/)
      .first(),
  ).toBeVisible()
  await checkA11y(page, "order confirmation")
})

adminJourneys()
