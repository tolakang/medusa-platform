import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { API, CC, PK, SKU, buyerToken, makeBuyer, signIn, store, storeGet, storePost } from "../lib/wholesale"

// Pages a buyer meets that the journeys in b2b/orders/checkout don't visit
// (local staging scenarios, docs/STAGING_LOCAL.md): the static pages, browsing
// and search, a CSV quick order, the join code on the account page, the cart
// locked while it waits for approval, and the accessibility of sign-up,
// account and orders. They run against the test stack and the local staging.

const LEGAL = ["terms", "privacy", "contact"]
const SIGNED_IN_ONLY = ["shipping", "returns", "store"]

test("a guest reads the legal pages; the other pages ask for a sign-in", async ({ page }) => {
  for (const name of LEGAL) {
    const res = await page.goto(`/${CC}/${name}`)
    expect(res?.status(), name).toBe(200)
    await expect(page).toHaveURL(new RegExp(`/${name}$`))
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible()
    await expectNoHorizontalScroll(page, name)
    await checkA11y(page, name)
  }
  for (const name of SIGNED_IN_ONLY) {
    await page.goto(`/${CC}/${name}`)
    await expect(page.getByTestId("login-page")).toBeVisible()
  }
})

test("a signed-in buyer reads the shipping and returns pages", async ({ page, request }) => {
  await signIn(page, await makeBuyer(request))
  for (const name of ["shipping", "returns"]) {
    const res = await page.goto(`/${CC}/${name}`)
    expect(res?.status(), name).toBe(200)
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible()
    await expectNoHorizontalScroll(page, name)
    await checkA11y(page, name)
  }
})

test("a buyer browses the catalog, a category and the search", async ({ page, request }) => {
  const buyer = await makeBuyer(request)
  await signIn(page, buyer)
  const token = await buyerToken(request, buyer)
  const { products } = await storeGet(request, "/store/products?fields=title,handle&limit=20", store(token))
  expect(products.length, "products in the Wholesale channel").toBeGreaterThan(0)

  await page.goto(`/${CC}/store`)
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await expect(page.getByTestId("products-list")).toBeVisible()
  await expectNoHorizontalScroll(page, "store")
  await checkA11y(page, "store")

  // A product page.
  await page.goto(`/${CC}/products/${products[0].handle}`)
  await expect(page.getByRole("heading", { level: 1 }).first()).toContainText(products[0].title)

  // A category that exists.
  const { product_categories: categories } = await storeGet(
    request,
    "/store/product-categories?fields=handle,name&limit=5",
    { "x-publishable-api-key": PK },
  )
  if (categories?.length) {
    const res = await page.goto(`/${CC}/categories/${categories[0].handle}`)
    expect(res?.status()).toBe(200)
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible()
    await expectNoHorizontalScroll(page, "category")
  }

  // Search: a word of the first product's title finds it; nonsense finds nothing.
  const word = String(products[0].title).split(/\s+/).find((w: string) => w.length > 3) ?? products[0].title
  await page.goto(`/${CC}/search?q=${encodeURIComponent(word)}`)
  await expect(page.getByTestId("search-container")).toBeVisible()
  await expect(page.getByText(products[0].title).first()).toBeVisible()
  await page.goto(`/${CC}/search?q=zzzzqqqq`)
  await expect(page.getByTestId("search-container")).toBeVisible()
  await expect(page.getByText(products[0].title)).toHaveCount(0)
})

test("quick order from a CSV file fills the cart", async ({ page, request }) => {
  const buyer = await makeBuyer(request)
  await signIn(page, buyer)
  await page.goto(`/${CC}/account/quick-order`)
  await page.getByTestId("quick-order-file").setInputFiles({
    name: "order.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(`sku,quantity\n${SKU},4\n`),
  })
  await expect(page.getByTestId("quick-order-input")).toHaveValue(new RegExp(`${SKU},4`))
  await page.getByTestId("quick-order-submit").click()
  await expect(page.getByTestId("quick-order-added")).toBeVisible()
  await page.goto(`/${CC}/cart`)
  await expect(page.getByRole("heading", { name: "You have 4 items in your cart" })).toBeVisible()
  // An unknown SKU is reported, not silently dropped.
  await page.goto(`/${CC}/account/quick-order`)
  await page.getByTestId("quick-order-input").fill("NO-SUCH-SKU, 1")
  await page.getByTestId("quick-order-submit").click()
  await expect(page.getByTestId("quick-order-added")).toHaveCount(0)
  await expect(page.getByText(/NO-SUCH-SKU/).first()).toBeVisible()
})

test("a signed-in customer without a company joins one with a join code on the account page", async ({ page, request }) => {
  const admin = await makeBuyer(request, { isAdmin: true, companyName: "Join Code Trading" })
  const lone = await makeBuyer(request, { company: false })
  const adminToken = await buyerToken(request, admin)
  const invite = await storePost(request, "/store/companies/me/employees", { email: lone.email }, store(adminToken))
  const code = JSON.stringify(invite).match(/"(?:join_code|code|token)":"([^"]+)"/)?.[1]
  expect(code, `a join code in ${JSON.stringify(invite)}`).toBeTruthy()

  await signIn(page, lone)
  await expect(page.getByTestId("join-company-card")).toBeVisible()
  await checkA11y(page, "account without a company")
  await page.getByTestId("join-code-input").fill("not-a-real-code")
  await page.getByTestId("join-button").click()
  await expect(page.getByRole("alert").first()).toBeVisible()
  await page.getByTestId("join-code-input").fill(code!)
  await page.getByTestId("join-button").click()
  await expect(page.getByTestId("join-company-card")).toHaveCount(0, { timeout: 30_000 })
  await page.goto(`/${CC}/account/company`)
  await expect(page.getByText("Join Code Trading").first()).toBeVisible()
})

test("a cart waiting for approval is locked: no more items, a notice says so", async ({ page, request }) => {
  const admin = await makeBuyer(request, { isAdmin: true })
  const employee = await makeBuyer(request, { companyId: admin.companyId! })
  const adminToken = await buyerToken(request, admin)
  await storePost(request, "/store/companies/me/approval-settings", { requires_admin_approval: true }, store(adminToken))

  // The employee's cart is the one in the browser (its cookie), filled by quick order.
  await signIn(page, employee)
  await page.goto(`/${CC}/account/quick-order`)
  await page.getByTestId("quick-order-input").fill(`${SKU}, 1`)
  await page.getByTestId("quick-order-submit").click()
  await expect(page.getByTestId("quick-order-added")).toBeVisible()
  const cartId = (await page.context().cookies()).find((c) => c.name === "_medusa_cart_id")?.value
  expect(cartId, "the shop's cart cookie").toBeTruthy()
  const token = await buyerToken(request, employee)
  await storePost(request, `/store/carts/${cartId}/approvals`, {}, store(token))

  // The API refuses a change to the locked cart.
  const { products } = await storeGet(request, "/store/products?fields=id,variants.id&limit=1", store(token))
  const add = await request.post(`${API}/store/carts/${cartId}/line-items`, {
    data: { variant_id: products[0].variants[0].id, quantity: 1 },
    headers: store(token),
  })
  expect(add.ok(), `adding to a locked cart: ${add.status()}`).toBeFalsy()

  // The shop says so, and no longer takes more items.
  await page.goto(`/${CC}/cart`)
  await expect(page.getByText("This cart is locked for approval.").first()).toBeVisible()
  await expectNoHorizontalScroll(page, "locked cart")
  await checkA11y(page, "locked cart")
  await page.goto(`/${CC}/account/quick-order`)
  await page.getByTestId("quick-order-input").fill(`${SKU}, 1`)
  await page.getByTestId("quick-order-submit").click()
  await expect(page.getByText(/pending approval|locked for approval/i).first()).toBeVisible()
})

test("sign-up, account and orders pages pass the accessibility scan", async ({ page, request }) => {
  await page.goto(`/${CC}/account`)
  await page.getByTestId("register-button").click()
  await expect(page.getByTestId("register-page")).toBeVisible()
  // Next.js streams the page title after the body; axe needs it in place.
  await expect(page).toHaveTitle(/.+/)
  await expectNoHorizontalScroll(page, "sign-up")
  await checkA11y(page, "sign-up")

  const buyer = await makeBuyer(request, { isAdmin: true })
  await signIn(page, buyer)
  await page.goto(`/${CC}/account`)
  await expectNoHorizontalScroll(page, "account")
  await checkA11y(page, "account")
  await page.goto(`/${CC}/account/orders`)
  await expectNoHorizontalScroll(page, "orders")
  await checkA11y(page, "orders")
})
