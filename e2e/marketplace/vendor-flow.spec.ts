import { expect, test, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import { PASSWORD, PORTAL, uniqueEmail } from "../lib/portal"
import { fillCambodianAddress, finishCheckout } from "../lib/shop"
import {
  approveVendor,
  createVendorWithProduct,
  expectNoSideScroll,
  portalSignIn,
  publishProducts,
  unique,
  verificationLink,
} from "../lib/vendor"

// Marketplace journeys (TASKS F-206, audit B MB7): a vendor opens a shop on the
// portal, lists a product with stock, a shopper buys from two vendors in one
// cart, and the vendor fulfils its part. Every portal page is also checked for
// sideways scroll (desktop and phone projects run the same file).

async function addToCart(page: Page, handle: string, count: number) {
  await page.goto(`/kh/products/${handle}`)
  // The phone layout has a second button in the sticky bar; use the first.
  const add = page.getByTestId("add-product-button").first()
  await expect(add).toHaveText("Add to cart")
  await add.click()
  await expect(page.getByTestId("add-to-cart-error")).toHaveCount(0)
  await expect(page.getByText(new RegExp(`Cart \\(${count}\\)`)).first()).toBeAttached()
}

test("@smoke a vendor lists a product with stock and fulfils a two-vendor order", async ({ page, request }) => {
  const id = unique()
  // Vendor B: made through the API, with one product in stock.
  const vendorB = await createVendorWithProduct(request, {
    name: `E2E Pottery ${id}`,
    product: `E2E Bowl ${id}`,
    stock: 3,
  })

  // Vendor A: opens its shop on the portal, with its own shop address.
  const email = uniqueEmail("vendor")
  const shopName = `E2E Crafts ${id}`
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "New vendor? Open a shop" }).click()
  await expectNoSideScroll(page, "vendor sign-up")
  await page.locator('input[name="name"]').fill(shopName)
  await page.locator('input[name="handle"]').fill(`e2e-crafts-${id}`)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.locator('input[name="confirm"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Create shop" }).click()
  await expect(page.getByText(`We emailed a link to ${email}`)).toBeVisible({ timeout: 30_000 })

  // The emailed link, then the marketplace's approval.
  const link = await verificationLink(request, email)
  await page.goto(`${PORTAL}${link.pathname}${link.search}`)
  await expect(page.getByText("Your email is confirmed")).toBeVisible({ timeout: 30_000 })
  const vendorId = await approveVendor(request, email)
  await portalSignIn(page, email)
  await checkA11y(page, "vendor overview")
  await expectNoSideScroll(page, "vendor overview")

  // A product with stock, sent for review; the marketplace publishes it.
  await page.goto(`${PORTAL}/products`)
  const productName = `E2E Vase ${id}`
  await page.locator('input[name="title"]').fill(productName)
  await page.locator('input[name="price"]').fill("12.50")
  await page.locator('input[name="stock"]').fill("5")
  await page.getByRole("button", { name: "Add product" }).click()
  await expect(page.getByText("is sent for review")).toBeVisible({ timeout: 30_000 })
  const [published] = await publishProducts(request, vendorId)
  expect(published.title).toBe(productName)

  // The stock can be changed in the list.
  await page.goto(`${PORTAL}/products`)
  await expectNoSideScroll(page, "vendor products")
  await checkA11y(page, "vendor products")
  await page.locator('input[name="quantity"]:visible').first().fill("7")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByText("Saved: 7")).toBeVisible({ timeout: 30_000 })

  // A shopper buys one product of each vendor in one cart.
  await addToCart(page, published.handle, 1)
  await addToCart(page, vendorB.product.handle, 2)
  await page.goto("/kh/cart")
  await expect(page.getByTestId("vendor-group-heading")).toHaveCount(2)
  await page.getByTestId("checkout-button").click()
  await fillCambodianAddress(page, "e2e-shopper@example.com")
  await page.getByTestId("submit-address-button").click()
  await finishCheckout(page)
  await expect(page.getByTestId("order-complete-container").getByText("Sold by")).toHaveCount(2)

  // Vendor A sees only its own part and fulfils it with a tracking number.
  await page.goto(`${PORTAL}/orders`)
  await expectNoSideScroll(page, "vendor orders")
  await expect(page.getByText(`1 × ${productName}`)).toBeVisible()
  await expect(page.locator("body")).not.toContainText(vendorB.product.title)
  await checkA11y(page, "vendor orders")
  await page.getByRole("button", { name: "Mark fulfilled" }).click()
  await page.getByLabel("Tracking number (optional)").fill("E2E123")
  await page.getByLabel("Tracking link (optional)").fill("https://example.com/track/E2E123")
  await expectNoSideScroll(page, "vendor fulfil form")
  await page.getByRole("button", { name: "Yes, mark fulfilled" }).click()
  // The page refreshes into the fulfilled state; the form message is gone.
  await expect(page.getByText("Tracking: E2E123")).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText("Fulfilled", { exact: false }).first()).toBeVisible()

  // The earnings and the payouts page, on every width.
  await page.goto(`${PORTAL}/payouts`)
  await expect(page.getByRole("heading", { name: "Earned, not in a payout yet" })).toBeVisible()
  await expect(page.locator("body")).not.toContainText("Nothing yet.")
  await expectNoSideScroll(page, "vendor payouts")
  await checkA11y(page, "vendor payouts")
  await page.goto(`${PORTAL}/settings`)
  await expectNoSideScroll(page, "vendor settings")

  // Vendor B (API): one order, its own product only.
  const res = await request.get(`${process.env.ADMIN_URL ?? "http://backend:9000"}/vendors/me/orders`, {
    headers: { authorization: `Bearer ${vendorB.token}` },
  })
  expect(res.ok()).toBeTruthy()
  const { orders } = await res.json()
  expect(orders).toHaveLength(1)
  expect(orders[0].items.map((i: { title: string }) => i.title)).toEqual([vendorB.product.title])
})

test("@smoke a Khmer shop name signs up with a shop address", async ({ page }) => {
  const id = unique()
  const email = uniqueEmail("vendor")
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "New vendor? Open a shop" }).click()
  await page.locator('input[name="name"]').fill(`ហាងផ្កា ${id}`)
  await page.locator('input[name="handle"]').fill(`khmer-${id}`)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.locator('input[name="confirm"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Create shop" }).click()
  await expect(page.getByText(`We emailed a link to ${email}`)).toBeVisible({ timeout: 30_000 })
})

test("@smoke the portal's sign-in and password pages fit the screen", async ({ page }) => {
  for (const path of ["/login", "/forgot-password", "/reset-password?token=x&email=a%40b.test", "/verify-account"]) {
    await page.goto(`${PORTAL}${path}`)
    await expectNoSideScroll(page, path)
  }
})

test("@smoke the shops directory is linked from the footer", async ({ page }) => {
  await page.goto("/kh")
  await expectNoSideScroll(page, "home")
  const link = page.getByTestId("footer-shops-link")
  await link.scrollIntoViewIfNeeded()
  await link.click()
  await expect(page).toHaveURL(/\/kh\/vendors$/)
  await expect(page.getByRole("heading", { name: "Shops" })).toBeVisible()
  await expectNoSideScroll(page, "shops directory")
})
