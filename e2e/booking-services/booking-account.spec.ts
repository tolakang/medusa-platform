import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { bookHaircut, signInCustomer } from "../lib/booking"
import { expectNoHorizontalScroll } from "../lib/layout"
import { verifiedCustomer } from "../lib/shop-account"

// A signed-in customer's booking life (F-183, audit B BB6): sign in, book,
// change the time, cancel with the refund shown first. Data: the stack's seeds
// (seed-booking-demo's Haircut). The test stack has no CAPTCHA and no email
// provider, so the account is verified through the admin API (TASKS P1-26).
// The order is paid later (manual), so a cancel says nothing was charged.
// The phone project runs the same journey at 390 px and checks the page never
// scrolls sideways.

test("@smoke a customer signs in, changes the time of a booking and cancels it", async ({ page, request }) => {
  const { email } = await verifiedCustomer(request)
  await signInCustomer(page, email)
  await bookHaircut(page, email)

  await page.goto("/kh/account/bookings")
  const upcoming = page.getByTestId("bookings-upcoming")
  const row = upcoming.getByTestId("booking-row").first()
  await expect(row).toContainText("Haircut")
  await checkA11y(page, "account bookings")
  await expectNoHorizontalScroll(page, "account bookings")

  // Change the time: a free time on a later day (the next day, or the next
  // open one), so it is never the booking's own time, whatever today is.
  const before = await row.innerText()
  await row.getByTestId("booking-change").click()
  const change = row.getByTestId("booking-change-time")
  const times = change.getByTestId("booking-new-time")
  await change.getByRole("button", { name: "Show times" }).click()
  const input = change.getByLabel("New day")
  for (let day = 1; day <= 7; day++) {
    const [y, m, d] = (await input.inputValue()).split("-").map(Number)
    await input.fill(new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10))
    // isVisible() doesn't wait, so wait for this day's answer: times, or "No free times".
    await expect(times.first().or(change.getByText("No free times that day."))).toBeVisible({ timeout: 15_000 })
    if (await times.first().isVisible()) break
  }
  await expect(times.first()).toBeVisible()
  await expectNoHorizontalScroll(page, "account bookings, change time open")
  await times.nth(Math.floor(Math.random() * (await times.count()))).click()
  await expectNoHorizontalScroll(page, "account bookings, new time chosen")
  await change.getByTestId("booking-move-confirm").click()
  await expect(page.getByTestId("booking-notice")).toHaveText("Moved to the new time.")
  await expect.poll(async () => upcoming.getByTestId("booking-row").first().innerText()).not.toBe(before)

  // Cancel: the refund is shown first, then confirmed.
  const moved = upcoming.getByTestId("booking-row").first()
  await moved.getByTestId("booking-cancel").click()
  await expect(moved.getByTestId("booking-cancel-refund")).toContainText(/nothing is charged|nothing to refund/i)
  await expectNoHorizontalScroll(page, "account bookings, cancel asked")
  await moved.getByTestId("booking-cancel-confirm").click()
  await expect(page.getByTestId("booking-notice")).toContainText(/Cancelled/)
  await expect(page.getByTestId("bookings-past").getByTestId("booking-row")).toHaveCount(1)
  await expect(upcoming.getByTestId("booking-row")).toHaveCount(0)
})

test("@smoke the booking pages never scroll sideways", async ({ page }) => {
  for (const [path, where] of [
    ["/kh", "home"],
    ["/kh/store", "store"],
    ["/kh/products/haircut", "service page"],
    ["/kh/cart", "empty cart"],
    ["/kh/account", "sign in"],
  ] as const) {
    await page.goto(path)
    await expectNoHorizontalScroll(page, where)
  }
})
