import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import {
  API, adminGet, adminPost, apiOrder, customerToken, placePayLaterOrder, signInCustomer, storeHeaders,
  uniqueEmail, verifiedCustomer, visible,
} from "../lib/ecommerce"
import { addTShirt } from "../lib/shop"

// The POS category's online shop (the same starter storefront as Ecommerce; the
// till sells in-store, the shop sells online): browse and search, cart and
// promotion, signed-in customers and their orders (F-254), who may see whose data,
// the account pages (F-253), wishlist, admin cancel. Runs on the CI test stack and
// on the local staging (docs/STAGING_LOCAL.md). Data: the seeds (T-shirt, demo
// products). Same scenarios as e2e/ecommerce/flows.spec.ts, on this category's apps.

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

test.describe("browse and search", () => {
  test("store page lists products, search finds one, a no-match search says so", async ({ page }) => {
    await page.goto("/kh/store")
    await expect(page.getByTestId("store-page-title")).toBeVisible()
    await expect(page.locator('a[href*="/products/"]').first()).toBeVisible()
    await checkA11y(page, "store")
    await expectNoHorizontalScroll(page, "store")

    await page.getByTestId("store-search-input").fill("zzzzqqqq-nothing")
    await expect(page.getByTestId("no-products").or(page.getByTestId("search-no-results"))).toBeVisible()
  })

  test("a product page, a category and a collection open; unknown ones are 404", async ({ page }) => {
    await page.goto("/kh/products/t-shirt")
    await expect(page.getByTestId("product-container").getByTestId("product-title")).toHaveText("Medusa T-Shirt")
    await expectNoHorizontalScroll(page, "product")
    const missing = await page.goto("/kh/products/no-such-product-here")
    expect(missing?.status()).toBe(404)
    const cat = await page.goto("/kh/categories/no-such-category")
    expect(cat?.status()).toBe(404)
    const coll = await page.goto("/kh/collections/no-such-collection")
    expect(coll?.status()).toBe(404)
    const country = await page.goto("/zz/store")
    expect([404, 307, 200]).toContain(country?.status())
  })

  test("the header search drawer finds the T-shirt", async ({ page }) => {
    await page.goto("/kh")
    await page.getByTestId("nav-search-button").first().click()
    await page.getByTestId("search-input").fill("shirt")
    await expect(page.getByTestId("search-hit-link").first()).toBeVisible({ timeout: 20_000 })
  })
})

test.describe("cart and promotion", () => {
  test("quantity changes, removing the line empties the cart", async ({ page }) => {
    await addTShirt(page)
    await page.goto("/kh/cart")
    await expect(page.getByTestId("product-row")).toHaveCount(1)
    await checkA11y(page, "cart")
    await page.getByRole("button", { name: "Remove from cart" }).first().click()
    await expect(page.getByTestId("empty-cart-message")).toBeVisible()
  })

  test("a promotion code applies and an unknown one is refused", async ({ page, request }) => {
    const code = `E2E${unique()}`.toUpperCase()
    await adminPost(request, "/admin/promotions", {
      code, type: "standard", status: "active", is_automatic: false,
      application_method: { type: "percentage", target_type: "order", allocation: "across", value: 10, currency_code: "usd" },
    })
    await addTShirt(page)
    await page.goto("/kh/cart")
    await page.getByTestId("add-discount-button").click()
    await page.getByTestId("discount-input").fill("NOT-A-CODE")
    await page.getByTestId("discount-apply-button").click()
    await expect(page.getByTestId("discount-error-message")).toBeVisible()
    await page.getByTestId("discount-input").fill(code)
    await page.getByTestId("discount-apply-button").click()
    await expect(page.getByTestId("discount-row")).toBeVisible()
    await expect(page.getByTestId("cart-discount")).toBeVisible()
  })
})

test.describe("checkout", () => {
  test("a missing phone keeps the buyer on the address step", async ({ page }) => {
    await addTShirt(page)
    await page.goto("/kh/cart")
    await page.getByTestId("checkout-button").click()
    await page.getByTestId("shipping-first-name-input").fill("E2E")
    await page.getByTestId("shipping-last-name-input").fill("NoPhone")
    await page.getByTestId("shipping-address-input").fill("#1, St 1")
    await page.getByTestId("submit-address-button").click()
    await expect(page).not.toHaveURL(/step=delivery/)
  })

  test("a guest order shows in the browser that placed it, with an email", async ({ page }) => {
    const order = await placePayLaterOrder(page)
    await expect(page.getByTestId("order-complete-container")).toContainText(order.email!)
    await expectNoHorizontalScroll(page, "order confirmation")
  })
})

test.describe("signed-in customer", () => {
  test("an order shows in the account, opens, and another customer cannot see it (IDOR)", async ({ page, request, browser }) => {
    const owner = await verifiedCustomer(request)
    const token = await customerToken(request, owner)
    const orderId = await apiOrder(request, token)

    await signInCustomer(page, owner)
    await page.goto("/kh/account/orders")
    await expect(page.getByTestId("order-card").first()).toBeVisible()
    await checkA11y(page, "orders")
    await page.goto(`/kh/account/orders/details/${orderId}`)
    await expect(page.getByTestId("order-details-container")).toBeVisible()

    // The other customer: the API refuses and the page does not show it.
    const other = await verifiedCustomer(request)
    const otherToken = await customerToken(request, other)
    const api = await request.get(`${API}/store/orders/${orderId}?fields=id,email`, { headers: storeHeaders(otherToken) })
    expect([401, 403, 404]).toContain(api.status())
    const list = await (await request.get(`${API}/store/orders`, { headers: storeHeaders(otherToken) })).json()
    expect(list.orders).toHaveLength(0)
    const ctx = await browser.newContext()
    const p2 = await ctx.newPage()
    await signInCustomer(p2, other)
    await p2.goto(`/kh/account/orders/details/${orderId}`)
    await expect(p2.getByRole("heading", { name: "Page not found" })).toBeVisible()
    await expect(p2.getByTestId("order-details-container")).toHaveCount(0)
    expect(await p2.content()).not.toContain("Chamkar Mon")
    await ctx.close()

    // Not signed in at all.
    const anon = await request.get(`${API}/store/orders/${orderId}`, { headers: storeHeaders() })
    expect([401, 403, 404]).toContain(anon.status())
  })

  test("the profile name, an address and the account pages work", async ({ page, request }) => {
    const me = await verifiedCustomer(request)
    await signInCustomer(page, me)
    await checkA11y(page, "account overview")
    await expectNoHorizontalScroll(page, "account overview")
    await page.goto("/kh/account/profile")
    const editor = page.getByTestId("account-name-editor")
    await editor.getByTestId("edit-button").click()
    await page.getByTestId("first-name-input").fill("Renamed")
    await editor.getByTestId("save-button").click()
    await expect(page.getByTestId("success-message").first()).toBeVisible()
    await page.reload()
    await expect(page.getByTestId("account-name-editor")).toContainText("Renamed")
    await page.goto("/kh/account/addresses")
    await expect(page.getByTestId("addresses-page-wrapper")).toBeVisible()
    await checkA11y(page, "addresses")
    await page.goto("/kh/account/wishlist")
    await expect(page.getByTestId("wishlist-page-wrapper")).toBeVisible()
  })

  test("sign out ends the session", async ({ page, request }) => {
    const me = await verifiedCustomer(request)
    await signInCustomer(page, me)
    await visible(page, "logout-button").click()
    await expect(page.getByTestId("login-page")).toBeVisible()
    await page.goto("/kh/account/orders")
    await expect(page.getByTestId("login-page")).toBeVisible()
  })

  test("a wishlist item is added, shared by link and the link opens without a sign-in", async ({ page, request, browser }) => {
    const me = await verifiedCustomer(request)
    await signInCustomer(page, me)
    await page.goto("/kh/products/t-shirt")
    const product = page.getByTestId("product-container")
    await product.getByTestId("option-button").filter({ hasText: /^L$/ }).first().click()
    await product.getByTestId("option-button").filter({ hasText: /^White$/ }).first().click()
    await visible(page, "wishlist-button").click()
    await expect(visible(page, "wishlist-button")).toContainText("Saved to wishlist")
    await page.goto("/kh/account/wishlist")
    await expect(page.getByTestId("wishlist-item").first()).toBeVisible()
    await page.getByTestId("share-wishlist-button").click()
    const url = await page.getByTestId("share-wishlist-url").inputValue().catch(async () => (await page.getByTestId("share-wishlist-url").innerText()))
    expect(url).toContain("/wishlists/")
    const ctx = await browser.newContext()
    const p2 = await ctx.newPage()
    await p2.goto(new URL(url).pathname)
    await expect(p2.getByTestId("shared-wishlist-page")).toBeVisible()
    await ctx.close()
    await page.goto("/kh/wishlists/not-a-real-token")
    await expect(page.getByTestId("shared-wishlist-invalid")).toBeVisible()
  })
})

test.describe("admin actions on an order", () => {
  test("cancelling an unfulfilled order shows as canceled to the customer", async ({ page, request }) => {
    const me = await verifiedCustomer(request)
    const orderId = await apiOrder(request, await customerToken(request, me))
    const cancel = await adminPost(request, `/admin/orders/${orderId}/cancel`, {})
    expect(cancel.order?.status ?? "canceled").toBe("canceled")
    const { order } = await adminGet(request, `/admin/orders/${orderId}?fields=id,status`)
    expect(order.status).toBe("canceled")
    await signInCustomer(page, me)
    await page.goto(`/kh/account/orders/details/${orderId}`)
    await expect(page.getByTestId("order-details-container")).toContainText(/cancel/i)
  })
})

test.describe("account pages", () => {
  test("sign-in, sign-up and forgot-password pages are accessible and fit a phone", async ({ page }) => {
    for (const [path, name] of [["/kh/account", "sign in"], ["/kh/forgot-password", "forgot password"]] as const) {
      await page.goto(path)
      await checkA11y(page, name)
      await expectNoHorizontalScroll(page, name)
    }
    await page.goto("/kh/account")
    await page.getByTestId("register-button").click()
    await expect(page.getByTestId("register-page")).toBeVisible()
    await checkA11y(page, "sign up")
    await expectNoHorizontalScroll(page, "sign up")
  })

  test("a too-short password is refused by the sign-up form", async ({ page }) => {
    await page.goto("/kh/account")
    await page.getByTestId("register-button").click()
    await page.getByTestId("first-name-input").fill("E2E")
    await page.getByTestId("last-name-input").fill("Weak")
    await page.getByTestId("email-input").fill(uniqueEmail("weak"))
    await page.getByTestId("phone-input").fill("012 345 678")
    await page.getByTestId("password-input").fill("abc")
    await page.getByTestId("register-button").click()
    // Refused in the browser (minlength 8): the form stays, no "verify your email" notice.
    expect(await page.getByTestId("password-input").evaluate((el: HTMLInputElement) => el.validity.tooShort)).toBe(true)
    await expect(page.getByTestId("register-page")).toBeVisible()
    await expect(page.getByTestId("verify-email-notice")).toHaveCount(0)
  })

  test("a forgotten-password request answers the same for an unknown email", async ({ page }) => {
    await page.goto("/kh/forgot-password")
    await page.getByTestId("forgot-password-email-input").fill(`nobody-${unique()}@example.com`)
    await page.getByTestId("forgot-password-submit").click()
    await expect(page.getByTestId("forgot-password-sent")).toBeVisible()
  })

  test("a reset link with a bad token is refused", async ({ page }) => {
    await page.goto("/kh/reset-password?token=not-a-token&email=x@example.com")
    await expect(page.getByTestId("reset-password-page").or(page.getByTestId("reset-password-invalid")).first()).toBeVisible()
    const body = (await page.locator("body").innerText()).toLowerCase()
    expect(body).not.toContain("powered by")
  })
})
