import { expect, test } from "@playwright/test"
import { OPENING_CASH, createRegister, openShift, receiptTotal, scan, signInNewCashier } from "../lib/pos"

// The till's money flows in a browser (TASKS F-162, audit B PB5): open a
// shift, sell for cash, close with the right variance, retry a sale whose
// answer was lost, and the payment-screen guards of F-160.

test("a cashier opens a shift, sells for cash and closes it with the right count", async ({ page, request }) => {
  const register = await createRegister(request)
  await signInNewCashier(page, request)
  await openShift(page, register)

  await scan(page)
  await page.getByRole("button", { name: /^Pay/ }).click()
  await page.getByLabel("Cash received").fill("1000")
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(page.getByText("Sale complete")).toBeVisible({ timeout: 30_000 })
  const total = await receiptTotal(page)
  expect(total).toBeGreaterThan(0)

  await page.getByRole("button", { name: "Next sale" }).click()
  await page.getByRole("button", { name: "Close shift" }).first().click()
  await page.getByLabel("Cash counted").fill((OPENING_CASH + total).toFixed(2))
  await page.getByRole("button", { name: "Close shift" }).last().click()
  await page.getByRole("button", { name: "Confirm close" }).click()
  await expect(page.getByRole("heading", { name: "Shift closed" })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText("Drawer matches")).toBeVisible()
})

test("a sale whose answer was lost is retried once, never abandoned by accident", async ({ page, request }) => {
  const register = await createRegister(request)
  await signInNewCashier(page, request)
  await openShift(page, register)
  await scan(page)

  // The first checkout never reaches the server (no answer); the next ones do.
  let dropped = false
  await page.route("**/api/pos/checkout", (route) => {
    if (route.request().method() === "POST" && !dropped) {
      dropped = true
      return route.abort("failed")
    }
    return route.continue()
  })

  await page.getByRole("button", { name: /^Pay/ }).click()
  await page.getByLabel("Cash received").fill("1000")
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(page.getByText(/may already be recorded/).first()).toBeVisible()

  // Back out: the sale stays locked and offers retry, check and abandon.
  await page.getByRole("button", { name: /^Back/ }).click()
  await expect(page.getByRole("button", { name: "Retry sale" })).toBeVisible()
  await expect(page.locator("fieldset[disabled]").first()).toBeVisible()

  // Abandon asks first; saying no keeps the sale.
  page.once("dialog", (d) => d.dismiss())
  await page.getByRole("button", { name: "Abandon sale" }).click()
  await expect(page.getByRole("button", { name: "Retry sale" })).toBeVisible()

  // Retry: same sale, recorded once.
  await page.getByRole("button", { name: "Retry sale" }).click()
  await page.getByRole("button", { name: "Complete sale" }).click()
  await expect(page.getByText("Sale complete")).toBeVisible({ timeout: 30_000 })
})

test("while paying, the sale is locked and Enter on Back goes back instead of selling", async ({ page, request }) => {
  const register = await createRegister(request)
  await signInNewCashier(page, request)
  await openShift(page, register)
  await scan(page)
  await page.getByRole("button", { name: /^Pay/ }).click()
  await page.getByRole("button", { name: /^Card/ }).click()

  // The scan field and the cart are locked while payment is open.
  await expect(page.getByRole("textbox", { name: "Barcode or SKU" })).toBeDisabled()
  await expect(page.getByRole("textbox", { name: "Promotion code" })).toBeDisabled()

  // Enter on the focused Back button does what Back says; it records nothing.
  await page.getByRole("button", { name: /^Back/ }).focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: /^Pay/ })).toBeVisible()
  await expect(page.getByText("Sale complete")).toHaveCount(0)
  await expect(page.getByRole("textbox", { name: "Barcode or SKU" })).toBeEnabled()
})
