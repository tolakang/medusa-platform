import { expect, type Locator, type Page } from "@playwright/test"
import { PASSWORD } from "./portal"
import { expectNoHorizontalScroll } from "./layout"

// Booking storefront helpers (F-183): the demo Haircut (kind A, 30 / 60 min,
// seed-booking-demo) and the account's Bookings page.

// Picks a free time: waits until the day's times (or "try the next day") have
// loaded, moves on while a day has none, then takes one of the times at random,
// so tests that run side by side (desktop and phone, the guest and the signed-in
// journey) don't hold the same time and refuse each other.
//
// It starts a few days ahead, on a day picked at random, not today: late in the
// day (or on a Sunday, when the shop is closed) today has few or no times, and
// the journeys would fight over them. The next-day loop covers a closed day.
export async function chooseFreeTime(picker: Locator) {
  const start = new Date(Date.now() + (2 + Math.floor(Math.random() * 10)) * 86_400_000)
  const settled = async () => {
    // The previous day's times stay on screen until the new ones have loaded.
    await picker.page().waitForTimeout(500)
    await expect(picker.getByText("Loading times…")).toBeHidden({ timeout: 15_000 })
  }
  await picker.getByTestId("booking-date").fill(start.toISOString().slice(0, 10))
  await settled()
  const slots = picker.getByTestId("booking-slot")
  const next = picker.getByTestId("booking-next-day")
  for (let day = 0; day < 10; day++) {
    await expect(slots.first().or(next)).toBeVisible()
    if (await slots.first().isVisible()) break
    // The list re-renders as the day changes: a missed click is tried again.
    await next.click({ timeout: 5000 }).catch(() => undefined)
    await settled()
  }
  await expect(slots.first()).toBeVisible()
  const count = await slots.count()
  await slots.nth(Math.floor(Math.random() * count)).click()
}

// Signs a verified customer in through the storefront's own form.
export async function signInCustomer(page: Page, email: string) {
  await page.goto("/kh/account")
  await page.getByTestId("email-input").fill(email)
  await page.getByTestId("password-input").fill(PASSWORD)
  await page.getByTestId("sign-in-button").click()
  // The account page also wraps the sign-in form, so wait for the overview.
  await expect(page.getByTestId("customer-email")).toHaveText(email)
}

// Books the first free 30-minute Haircut time, pays later, and waits for the
// confirmation. The phone-width check runs on the pages it passes.
export async function bookHaircut(page: Page, email: string) {
  await page.goto("/kh/products/haircut")
  const picker = page.getByTestId("booking-picker")
  await expect(picker).toBeVisible()
  await picker.getByTestId("booking-length").filter({ hasText: "30 min" }).click()
  await chooseFreeTime(picker)
  await expectNoHorizontalScroll(page, "service page with a time chosen")
  await picker.getByTestId("booking-submit").click()

  await expect(page).toHaveURL(/\/kh\/cart/)
  await expect(page.getByTestId("product-row")).toHaveCount(1)
  await expectNoHorizontalScroll(page, "cart with a booking")
  await page.getByTestId("checkout-button").click()

  // A signed-in customer already has an email: checkout opens at payment.
  const contact = page.getByTestId("service-contact-form")
  const payLater = page.getByText("Pay later (cash or bank transfer)")
  await expect(contact.or(payLater)).toBeVisible()
  if (await contact.isVisible()) {
    await contact.locator('input[name="first_name"]').fill("E2E")
    await contact.locator('input[name="last_name"]').fill("Customer")
    await contact.locator('input[name="email"]').fill(email)
    await contact.locator('input[name="phone"]').fill("012 345 678")
    await expectNoHorizontalScroll(page, "checkout contact")
    await page.getByTestId("submit-contact-button").click()
  }
  await page.getByText("Pay later (cash or bank transfer)").click()
  await page.getByTestId("submit-payment-button").click()
  await page.getByTestId("submit-order-button").click()
  await expect(page.getByTestId("order-complete-container")).toBeVisible({ timeout: 30_000 })
}
