import { expect, type Page } from "@playwright/test"
import { PASSWORD } from "./portal"
import { expectNoHorizontalScroll } from "./layout"

// Booking storefront helpers (F-183): the demo Haircut (kind A, 30 / 60 min,
// seed-booking-demo) and the account's Bookings page.

// Signs a verified customer in through the storefront's own form.
export async function signInCustomer(page: Page, email: string) {
  await page.goto("/kh/account")
  await page.getByTestId("email-input").fill(email)
  await page.getByTestId("password-input").fill(PASSWORD)
  await page.getByTestId("sign-in-button").click()
  await expect(page.getByTestId("account-page")).toBeVisible()
}

// Books the first free 30-minute Haircut time, pays later, and waits for the
// confirmation. The phone-width check runs on the pages it passes.
export async function bookHaircut(page: Page, email: string) {
  await page.goto("/kh/products/haircut")
  const picker = page.getByTestId("booking-picker")
  await expect(picker).toBeVisible()
  await picker.getByTestId("booking-length").filter({ hasText: "30 min" }).click()
  const slot = picker.getByTestId("booking-slot").first()
  for (let i = 0; i < 7 && !(await slot.isVisible().catch(() => false)); i++) {
    const next = picker.getByTestId("booking-next-day")
    if (await next.isVisible().catch(() => false)) await next.click()
    else await page.waitForTimeout(1000)
  }
  await slot.click()
  await expectNoHorizontalScroll(page, "service page with a time chosen")
  await picker.getByTestId("booking-submit").click()

  await expect(page).toHaveURL(/\/kh\/cart/)
  await expect(page.getByTestId("product-row")).toHaveCount(1)
  await expectNoHorizontalScroll(page, "cart with a booking")
  await page.getByTestId("checkout-button").click()

  const contact = page.getByTestId("service-contact-form")
  await contact.locator('input[name="first_name"]').fill("E2E")
  await contact.locator('input[name="last_name"]').fill("Customer")
  await contact.locator('input[name="email"]').fill(email)
  await contact.locator('input[name="phone"]').fill("012 345 678")
  await expectNoHorizontalScroll(page, "checkout contact")
  await page.getByTestId("submit-contact-button").click()
  await page.getByText("Pay later (cash or bank transfer)").click()
  await page.getByTestId("submit-payment-button").click()
  await page.getByTestId("submit-order-button").click()
  await expect(page.getByTestId("order-complete-container")).toBeVisible({ timeout: 30_000 })
}
