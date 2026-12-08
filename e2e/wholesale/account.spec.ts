import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { CC, CITY, SKU, makeBuyer, signIn } from "../lib/wholesale"

// Account pages of the wholesale storefront (TASKS F-241, F-242): sign-up that
// failed halfway, the company page, quick order and the pages a buyer reads on
// a phone. Run on the desktop and the phone project alike.

test("a customer without a company creates one on the account page (F-241)", async ({ page, request }) => {
  // Sign-up made the customer, then the company step failed: no employee.
  const buyer = await makeBuyer(request, { company: false })
  await signIn(page, buyer)

  await expect(page.getByTestId("join-company-card")).toBeVisible()
  await expect(page.getByTestId("create-company-card")).toBeVisible()
  await expectNoHorizontalScroll(page, "account without a company")
  await checkA11y(page, "account without a company")

  await page.getByTestId("create-company-name").fill("Retry Trading")
  await page.getByLabel("Company address").fill("1 Test Street")
  await page.getByLabel("Company city").fill(CITY)
  await page.getByLabel("Company zip").fill("10115")
  await page.getByTestId("create-company-country").selectOption({ index: 1 })
  await page.getByTestId("create-company-currency").selectOption({ index: 1 })
  await page.getByTestId("create-company-button").click()

  // The company exists: the cards are gone and the company page lists the buyer.
  await expect(page.getByTestId("create-company-card")).toHaveCount(0)
  await page.goto(`/${CC}/account/company`)
  await expect(page.getByText("Retry Trading").first()).toBeVisible()
})

test("company page: employee editor, one honest toast, phone width (F-241, F-242)", async ({ page, request }) => {
  const admin = await makeBuyer(request, { isAdmin: true })
  // A colleague with a long address: it must wrap, not widen the page.
  await makeBuyer(request, {
    companyId: admin.companyId!,
    emailPrefix: "a-colleague-with-a-really-long-email-address-for-the-layout-check",
  })
  await signIn(page, admin)

  await page.goto(`/${CC}/account/company`)
  await expect(page.getByRole("button", { name: "Edit" }).first()).toBeVisible()
  await expectNoHorizontalScroll(page, "company page")
  await checkA11y(page, "company page")

  // Closed editor: no hidden fields in the tab order (F-242).
  await expect(page.getByLabel("Spending limit", { exact: true })).toHaveCount(0)
  await expect(page.getByLabel("Permissions", { exact: true })).toHaveCount(0)

  // The only admin can't make themselves an employee: the backend refuses, the
  // buyer sees that one error, never "Employee updated" as well (F-241).
  const own = page.getByTestId("employee").filter({ hasText: "(You)" })
  await own.getByRole("button", { name: "Edit" }).click()
  await own.getByLabel("Permissions", { exact: true }).selectOption("false")
  await own.getByRole("button", { name: "Save" }).click()
  await expect(page.locator("[data-sonner-toast]").first()).toBeVisible()
  await expect(page.getByText("Employee updated")).toHaveCount(0)
  await expect(own.getByLabel("Permissions", { exact: true })).toBeVisible()

  // Cancel and Edit again: the unsaved change is gone.
  await own.getByRole("button", { name: "Cancel" }).click()
  await own.getByRole("button", { name: "Edit" }).click()
  await expect(own.getByLabel("Permissions", { exact: true })).toHaveValue("true")
})

test("quick order: the CSV upload is a button and reads a file (F-242)", async ({ page, request }) => {
  const buyer = await makeBuyer(request)
  await signIn(page, buyer)
  await page.goto(`/${CC}/account/quick-order`)

  const upload = page.getByTestId("quick-order-upload")
  await upload.focus()
  await expect(upload).toBeFocused()
  await page.getByTestId("quick-order-file").setInputFiles({
    name: "order.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`sku,quantity\n${SKU},2\n`),
  })
  await expect(page.getByTestId("quick-order-input")).toHaveValue(new RegExp(`${SKU},2`))
  await expectNoHorizontalScroll(page, "quick order")
})

test("the buyer's pages do not scroll sideways (F-242)", async ({ page, request }) => {
  const buyer = await makeBuyer(request, { isAdmin: true })
  await signIn(page, buyer)
  for (const path of [
    `/${CC}/account`,
    `/${CC}/account/orders`,
    `/${CC}/account/quotes`,
    `/${CC}/account/approvals`,
    `/${CC}/account/invoices`,
    `/${CC}/account/profile`,
    `/${CC}/account/addresses`,
    `/${CC}/cart`,
    `/${CC}/store`,
  ]) {
    await page.goto(path)
    await expect(page.locator("main, [data-testid]").first()).toBeVisible()
    await expectNoHorizontalScroll(page, path)
  }
})
