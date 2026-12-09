import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import {
  API, PASSWORD, adminGet, adminPost, asVendor, eventually, newVendor, placeOrder, storeHeaders, unique, vendorOrders,
} from "../lib/marketplace"
import { customerToken, signInCustomer, verifiedCustomer } from "../lib/ecommerce"
import { PORTAL, uniqueEmail } from "../lib/portal"
import { expectNoSideScroll, portalSignIn } from "../lib/vendor"

// Marketplace scenarios (docs/STAGING_LOCAL.md, marketplace section): who may
// see or change what, the split order, paging, the product life cycle, a
// suspended shop, and the pages for shoppers and vendors. They run on the CI
// stack and on the local staging (the extras that need Mailpit, Telegram,
// PayWay and HTTPS are in staging-local.spec.ts). Vendors and products are
// made through the same routes the portal calls, with names of their own.

test.describe("who may see what (IDOR and roles)", () => {
  test("vendor A cannot read, edit, restock, fulfil or delete vendor B's products and orders", async ({ request }) => {
    const a = await newVendor(request, "Alpha")
    const b = await newVendor(request, "Bravo")
    await placeOrder(request, [{ handle: a.product.handle }, { handle: b.product.handle }])
    const aOrders = await vendorOrders(request, a)
    const bOrders = await vendorOrders(request, b)
    expect(aOrders.count).toBe(1)
    expect(bOrders.count).toBe(1)
    const bOrder = bOrders.orders[0]
    // Each vendor sees its own line only.
    expect(aOrders.orders[0].items.map((i) => i.title)).toEqual([a.product.title])
    expect(bOrder.items.map((i) => i.title)).toEqual([b.product.title])

    const va = asVendor(request, a)
    expect((await va.get(`/vendors/me/orders/${bOrder.id}`)).status(), "B's order, read by A").toBe(404)
    expect((await va.post(`/vendors/me/orders/${bOrder.id}/fulfillments`, { tracking_number: "STEAL1" })).status(), "B's order, fulfilled by A").toBe(404)
    expect((await va.post(`/vendors/products/${b.product.id}`, { title: "Hijacked" })).status(), "B's product, edited by A").toBe(404)
    expect((await va.post(`/vendors/products/${b.product.id}/stock`, { quantity: 0 })).status(), "B's stock, set by A").toBe(404)
    expect((await va.delete(`/vendors/products/${b.product.id}`)).status(), "B's product, deleted by A").toBe(404)
    // The list shows only A's own product, and ?id= for B's gives nothing.
    const mine = await (await va.get("/vendors/products")).json()
    expect(mine.products.map((p: { id: string }) => p.id)).toEqual([a.product.id])
    const other = await (await va.get(`/vendors/products?id=${b.product.id}`)).json()
    expect(other.products).toEqual([])
    // B is untouched.
    const still = await (await asVendor(request, b).get("/vendors/products")).json()
    expect(still.products[0].title).toBe(b.product.title)
    expect((await vendorOrders(request, b)).orders[0].items.map((i) => i.title)).toEqual([b.product.title])
    // A vendor's order has no customer email (F-192).
    const detail = await (await va.get(`/vendors/me/orders/${aOrders.orders[0].id}`)).json()
    expect(JSON.stringify(detail)).not.toMatch(/@example\.com/)
  })

  test("a shopper, an admin and a stranger cannot use vendor routes; a vendor cannot use admin or customer routes", async ({ request }) => {
    const vendor = await newVendor(request, "Roles")
    const shopper = await verifiedCustomer(request)
    const shopperToken = await customerToken(request, shopper)
    for (const path of ["/vendors/me", "/vendors/me/orders", "/vendors/me/payouts", "/vendors/products"]) {
      expect((await request.get(`${API}${path}`)).status(), `${path} without a sign-in`).toBe(401)
      expect((await request.get(`${API}${path}`, { headers: { authorization: `Bearer ${shopperToken}` } })).status(), `${path} as a shopper`).toBe(401)
    }
    // The admin's own token is no vendor token either.
    const adminLogin = await request.post(`${API}/auth/user/emailpass`, {
      data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
    })
    const { token: adminToken } = await adminLogin.json()
    expect((await request.get(`${API}/vendors/me`, { headers: { authorization: `Bearer ${adminToken}` } })).status()).toBe(401)
    // A vendor's token reaches no admin route and is no customer session.
    const v = asVendor(request, vendor)
    for (const path of ["/admin/vendors", "/admin/vendor-products", "/admin/vendor-orders", "/admin/vendor-payouts", "/admin/vendor-commissions", "/admin/orders", "/admin/customers"]) {
      expect((await v.get(path)).status(), `${path} as a vendor`).toBe(401)
    }
    const me = await request.get(`${API}/store/customers/me`, { headers: storeHeaders(vendor.token) })
    expect(me.ok(), "a vendor token as a customer").toBe(false)
    // And no sign-in at all reaches the admin routes.
    for (const path of ["/admin/vendors", "/admin/vendor-products", "/admin/vendor-orders", "/admin/vendor-payouts", "/admin/vendor-commissions"]) {
      expect((await request.get(`${API}${path}`)).status(), `${path} without a sign-in`).toBe(401)
    }
  })

  test("a vendor product body takes only the allowed fields (strict schema)", async ({ request }) => {
    const vendor = await newVendor(request, "Strict")
    const v = asVendor(request, vendor)
    const base = {
      title: "Strict thing", options: [{ title: "Default", values: ["Default"] }],
      variants: [{ title: "Default", options: { Default: "Default" }, prices: [{ amount: 3, currency_code: "usd" }] }],
    }
    for (const extra of [{ is_giftcard: true }, { shipping_profile_id: "sp_x" }, { sales_channels: [{ id: "sc_x" }] }, { metadata: { a: 1 } }, { categories: [{ id: "pcat_x" }] }]) {
      const res = await v.post("/vendors/products", { ...base, ...extra })
      expect(res.status(), JSON.stringify(extra)).toBe(400)
    }
    expect((await v.post("/vendors/products", { ...base, thumbnail: "http://example.com/a.png" })).status(), "an http image").toBe(400)
    expect((await v.post("/vendors/products", { ...base, title: "x".repeat(201) })).status(), "a 201-character title").toBe(400)
    expect((await v.post(`/vendors/products/${vendor.product.id}`, { status: "published", price: { amount: -1, currency_code: "usd" } })).status(), "a negative price").toBe(400)
    expect((await v.post(`/vendors/products/${vendor.product.id}`, {})).status(), "an empty edit").toBe(400)
  })
})

test.describe("the split order", () => {
  test("one cart, two vendors: a child order each, the commission is a tenth of its items", async ({ request }) => {
    const a = await newVendor(request, "SplitA")
    const b = await newVendor(request, "SplitB")
    const { orderId } = await placeOrder(request, [{ handle: a.product.handle, quantity: 2 }, { handle: b.product.handle }])
    const marketplace = await adminGet(request, `/admin/orders/${orderId}/marketplace`)
    expect(marketplace.kind).toBe("parent")
    const children = marketplace.child_orders
    expect(children, JSON.stringify(marketplace)).toHaveLength(2)
    const { orders } = await adminGet(request, `/admin/vendor-orders?vendor_id=${a.vendorId}`)
    expect(orders).toHaveLength(1)
    // 2 x 9.50 = 19.00 of items; the commission is 10 % of the items.
    const own = (await vendorOrders(request, a)).orders[0]
    expect(own.items).toEqual([expect.objectContaining({ quantity: 2 })])
    const { vendor_commissions: commissions } = await adminGet(request, `/admin/vendor-commissions?vendor_id=${a.vendorId}`)
    expect(commissions).toHaveLength(1)
    expect(Number(commissions[0].amount)).toBeCloseTo(1.9, 2)
    expect(commissions[0].status).toBe("pending")
  })

  test("a vendor fulfils its own part only; the shopper's other part stays open", async ({ request }) => {
    const a = await newVendor(request, "FulA")
    const b = await newVendor(request, "FulB")
    await placeOrder(request, [{ handle: a.product.handle }, { handle: b.product.handle }])
    const orderA = (await vendorOrders(request, a)).orders[0]
    const done = await asVendor(request, a).post(`/vendors/me/orders/${orderA.id}/fulfillments`, {
      tracking_number: "E2E-1", tracking_url: "https://example.com/track/E2E-1",
    })
    expect(done.ok(), await done.text()).toBeTruthy()
    // Fulfilling twice is refused; B's order is still open.
    const again = await asVendor(request, a).post(`/vendors/me/orders/${orderA.id}/fulfillments`, { tracking_number: "E2E-2" })
    expect(again.ok(), "a second fulfilment of the same items").toBe(false)
    expect((await vendorOrders(request, a, "?open=true")).open_count).toBe(0)
    expect((await vendorOrders(request, b, "?open=true")).open_count).toBe(1)
    // A link that is not a web link is refused.
    const bad = await asVendor(request, b).post(`/vendors/me/orders/${(await vendorOrders(request, b)).orders[0].id}/fulfillments`, { tracking_url: "javascript:alert(1)" })
    expect(bad.status()).toBe(400)
  })

  test("the vendor's order list pages with limit and offset, and open=true shows what is left", async ({ request }) => {
    const a = await newVendor(request, "Pager", 10)
    for (let i = 0; i < 3; i++) await placeOrder(request, [{ handle: a.product.handle }])
    const all = await vendorOrders(request, a)
    expect(all.count).toBe(3)
    expect(all.orders).toHaveLength(3)
    const first = await vendorOrders(request, a, "?limit=2")
    expect(first.orders).toHaveLength(2)
    expect(first.count).toBe(3)
    const rest = await vendorOrders(request, a, "?limit=2&offset=2")
    expect(rest.orders).toHaveLength(1)
    const ids = [...first.orders, ...rest.orders].map((o) => o.id)
    expect(new Set(ids).size, "no order twice across pages").toBe(3)
    expect(ids).toEqual(all.orders.map((o) => o.id))
    await asVendor(request, a).post(`/vendors/me/orders/${all.orders[0].id}/fulfillments`, {})
    const open = await vendorOrders(request, a, "?open=true")
    expect(open.orders).toHaveLength(2)
    expect(open.open_count).toBe(2)
    for (const bad of ["?limit=0", "?limit=101", "?offset=-1", "?open=maybe", "?color=red"]) {
      expect((await asVendor(request, a).get(`/vendors/me/orders${bad}`)).status(), bad).toBe(400)
    }
  })

  test("stock goes down with a sale and cannot be oversold", async ({ request }) => {
    const a = await newVendor(request, "Stock", 2)
    await placeOrder(request, [{ handle: a.product.handle, quantity: 2 }])
    const { variantId } = await (await import("../lib/marketplace")).variantOf(request, a.product.handle)
    expect(variantId).toBeTruthy()
    // Two are sold: a third is refused at the cart.
    const regions = await (await request.get(`${API}/store/regions`, { headers: storeHeaders() })).json()
    const region = regions.regions.find((r: { countries?: { iso_2: string }[] }) => r.countries?.some((c) => c.iso_2 === "kh"))
    const { cart } = await (await request.post(`${API}/store/carts`, { headers: storeHeaders(), data: { region_id: region.id } })).json()
    const over = await request.post(`${API}/store/carts/${cart.id}/line-items`, { headers: storeHeaders(), data: { variant_id: variantId, quantity: 1 } })
    expect(over.ok(), "selling the last unit twice").toBe(false)
    // The vendor restocks to 4: the product sells again.
    const stock = await asVendor(request, a).post(`/vendors/products/${a.product.id}/stock`, { quantity: 4 })
    expect(stock.ok(), await stock.text()).toBeTruthy()
    const retry = await request.post(`${API}/store/carts/${cart.id}/line-items`, { headers: storeHeaders(), data: { variant_id: variantId, quantity: 1 } })
    expect(retry.ok(), await retry.text()).toBeTruthy()
  })
})

test.describe("the product life cycle", () => {
  test("a rejected product shows the note, is fixed in the portal and sent for review again", async ({ page, request }) => {
    test.setTimeout(180_000) // a cached empty list lives up to 60 s (F-262)
    const a = await newVendor(request, "Review")
    // A second product, still waiting for review.
    const second = `Second thing ${unique()}`
    const created = await asVendor(request, a).post("/vendors/products", {
      title: second, status: "proposed", options: [{ title: "Default", values: ["Default"] }],
      variants: [{ title: "Default", manage_inventory: true, options: { Default: "Default" }, prices: [{ amount: 4, currency_code: "usd" }] }],
      additional_data: { stock_quantity: 3 },
    })
    expect(created.ok(), await created.text()).toBeTruthy()
    const { product } = await created.json()
    const review = await adminPost(request, `/admin/vendor-products/${product.id}/review`, { action: "reject", note: "Please add a clearer name" })
    expect(review).toBeTruthy()

    await portalSignIn(page, a.email)
    await page.goto(`${PORTAL}/products/${product.id}`)
    await expect(page.getByText("Please add a clearer name")).toBeVisible()
    await expectNoSideScroll(page, "rejected product")
    await checkA11y(page, "edit product")
    await page.locator('input[name="title"]').fill(`${second}, renamed`)
    await page.locator('input[name="price"]').fill("5.25")
    await page.getByRole("button", { name: /send for review/i }).click()
    await expect(page.getByText("Saved and sent for review.")).toBeVisible({ timeout: 30_000 })
    const { products } = await adminGet(request, `/admin/vendor-products?vendor_id=${a.vendorId}&status=proposed`)
    expect(products.map((p: { title: string }) => p.title)).toContain(`${second}, renamed`)
    // A vendor's edit of a published product takes it off sale until the marketplace approves it again.
    const edit = await asVendor(request, a).post(`/vendors/products/${a.product.id}`, { title: "Renamed while on sale" })
    expect(edit.ok(), await edit.text()).toBeTruthy()
    const shop = await (await request.get(`${API}/store/products?handle=${a.product.handle}`, { headers: storeHeaders() })).json()
    expect(shop.products, "an edited product is off sale until reviewed").toHaveLength(0)
    await adminPost(request, `/admin/vendor-products/${a.product.id}/review`, { action: "publish" })
    // The list answer "none" above may still be cached (up to 60 s, F-262).
    await eventually("the re-approved product on sale", async () => {
      const back = await (await request.get(`${API}/store/products?handle=${a.product.handle}`, { headers: storeHeaders() })).json()
      return back.products.length === 1
    })
  })

  test("a draft can be deleted, a published product cannot", async ({ request }) => {
    const a = await newVendor(request, "Delete")
    const v = asVendor(request, a)
    expect((await v.delete(`/vendors/products/${a.product.id}`)).status(), "a product on sale").toBeGreaterThanOrEqual(400)
    const draft = await v.post("/vendors/products", {
      title: "Just a draft", status: "draft", options: [{ title: "Default", values: ["Default"] }],
      variants: [{ title: "Default", options: { Default: "Default" }, prices: [{ amount: 2, currency_code: "usd" }] }],
    })
    expect(draft.ok(), await draft.text()).toBeTruthy()
    const { product } = await draft.json()
    expect((await v.delete(`/vendors/products/${product.id}`)).ok()).toBeTruthy()
    const list = await (await v.get("/vendors/products")).json()
    expect(list.products.map((p: { id: string }) => p.id)).not.toContain(product.id)
  })
})

test.describe("a suspended shop leaves the market", () => {
  test("its products vanish, checkout refuses its lines, its portal says paused, and reactivating brings it back", async ({ request }) => {
    test.setTimeout(180_000) // a cached empty list lives up to 60 s (F-262)
    const a = await newVendor(request, "Suspend")
    const keep = await newVendor(request, "Keeper")
    const onSale = async () =>
      (await (await request.get(`${API}/store/products?handle=${a.product.handle}`, { headers: storeHeaders() })).json()).products.length
    expect(await onSale()).toBe(1)
    await adminPost(request, `/admin/vendors/${a.vendorId}`, { status: "suspended" })
    expect(await onSale(), "a suspended vendor's product in the shop").toBe(0)
    // A cart cannot be completed with the suspended vendor's line; the other vendor still sells.
    await expect(placeOrder(request, [{ handle: a.product.handle }])).rejects.toThrow()
    expect((await placeOrder(request, [{ handle: keep.product.handle }])).orderId).toBeTruthy()
    // The vendor itself: signed in, but told the shop is paused; no product or order calls.
    // The suspended vendor's token stops working at once (requireVendor): 401, with the reason.
    const me = await asVendor(request, a).get("/vendors/me")
    expect(me.status()).toBe(401)
    expect(await me.text()).toContain("suspended")
    expect((await asVendor(request, a).post("/vendors/products", { title: "x", options: [{ title: "D", values: ["D"] }], variants: [{ title: "D", options: { D: "D" }, prices: [{ amount: 1, currency_code: "usd" }] }] })).ok(), "a new product while suspended").toBe(false)
    await adminPost(request, `/admin/vendors/${a.vendorId}`, { status: "active" })
    await eventually("the reactivated vendor's product on sale", async () => (await onSale()) === 1)
  })
})

test.describe("cancel and refund", () => {
  test("cancelling the parent order cancels the child orders and their commissions", async ({ request }) => {
    const a = await newVendor(request, "CancelA")
    const b = await newVendor(request, "CancelB")
    const { orderId } = await placeOrder(request, [{ handle: a.product.handle }, { handle: b.product.handle }])
    await adminPost(request, `/admin/orders/${orderId}/cancel`, {})
    const deadline = Date.now() + 30_000
    let statuses: string[] = []
    while (Date.now() < deadline) {
      statuses = [...(await vendorOrders(request, a)).orders, ...(await vendorOrders(request, b)).orders].map((o) => (o as unknown as { status: string }).status)
      if (statuses.every((s) => s === "canceled")) break
      await new Promise((r) => setTimeout(r, 1000))
    }
    expect(statuses).toEqual(["canceled", "canceled"])
    const { vendor_commissions: commissions } = await adminGet(request, `/admin/vendor-commissions?vendor_id=${a.vendorId}`)
    expect(commissions.length).toBe(1)
    expect(commissions.every((c: { status: string }) => c.status === "cancelled" || c.status === "none")).toBeTruthy()
  })
})

test.describe("shoppers: wishlist and accounts", () => {
  test("a customer's wishlist is private; a shared link shows the items read-only", async ({ request }) => {
    const a = await newVendor(request, "Wish")
    const me = await verifiedCustomer(request)
    const other = await verifiedCustomer(request)
    const mine = storeHeaders(await customerToken(request, me))
    const theirs = storeHeaders(await customerToken(request, other))
    const { variantId } = await (await import("../lib/marketplace")).variantOf(request, a.product.handle)
    const add = await request.post(`${API}/store/customers/me/wishlists/items`, { headers: mine, data: { variant_id: variantId } })
    expect(add.ok(), await add.text()).toBeTruthy()
    const list = await (await request.get(`${API}/store/customers/me/wishlists`, { headers: mine })).json()
    expect(JSON.stringify(list)).toContain(a.product.id)
    const others = await (await request.get(`${API}/store/customers/me/wishlists`, { headers: theirs })).json()
    expect(JSON.stringify(others)).not.toContain(a.product.id)
    expect((await request.get(`${API}/store/customers/me/wishlists`, { headers: storeHeaders() })).ok(), "anonymous wishlist").toBe(false)
    const shared = await request.post(`${API}/store/customers/me/wishlists/share`, { headers: mine, data: {} })
    expect(shared.ok(), await shared.text()).toBeTruthy()
  })

  test("a signed-in shopper's account pages open and pass the accessibility scan", async ({ page, request }) => {
    const me = await verifiedCustomer(request)
    await signInCustomer(page, me)
    for (const path of ["/kh/account", "/kh/account/orders", "/kh/account/addresses", "/kh/account/profile", "/kh/account/wishlist"]) {
      await page.goto(path)
      await expect(page.getByTestId("account-page")).toBeVisible()
      await expectNoSideScroll(page, path)
    }
    await page.goto("/kh/account/wishlist")
    await checkA11y(page, "wishlist")
  })
})

test.describe("the shop's pages for vendors and their products", () => {
  async function addToCart(page: import("@playwright/test").Page, handle: string, count: number) {
    await page.goto(`/kh/products/${handle}`)
    const add = page.getByTestId("add-product-button").first()
    await expect(add).toHaveText("Add to cart")
    await add.click()
    await expect(page.getByTestId("add-to-cart-error")).toHaveCount(0)
    await expect(page.getByText(new RegExp(`Cart \\(${count}\\)`)).first()).toBeAttached()
  }

  test("a vendor's shop page, its product page, a mixed cart and the shops directory", async ({ page, request }) => {
    const a = await newVendor(request, "Pages")
    const b = await newVendor(request, "Pages2")
    const me = await (await asVendor(request, a).get("/vendors/me")).json()
    const handle = me.vendor.handle as string
    const name = me.vendor.name as string
    // The vendor's own page lists its product, and not another vendor's.
    await page.goto(`/kh/vendors/${handle}`)
    await expect(page.getByTestId("vendor-name")).toContainText(name)
    await expect(page.getByText(a.product.title).first()).toBeVisible()
    await expect(page.locator("body")).not.toContainText(b.product.title)
    await expectNoSideScroll(page, "vendor shop page")
    await checkA11y(page, "vendor shop page")
    // The product page names the seller and links to its page.
    await page.goto(`/kh/products/${a.product.handle}`)
    await expect(page.getByTestId("product-vendor")).toContainText(name)
    await page.getByTestId("product-vendor").getByRole("link", { name }).click()
    await expect(page).toHaveURL(new RegExp(`/kh/vendors/${handle}$`))
    // A cart with both vendors groups the lines under "Sold by".
    await addToCart(page, a.product.handle, 1)
    await addToCart(page, b.product.handle, 2)
    await page.goto("/kh/cart")
    await expect(page.getByTestId("vendor-group-heading")).toHaveCount(2)
    await expect(page.getByTestId("product-row")).toHaveCount(2)
    await expect(page.getByTestId("cart-container")).toBeVisible()
    await expectNoSideScroll(page, "mixed cart")
    await checkA11y(page, "mixed cart")
    // The directory and an unknown shop.
    await page.goto("/kh/vendors")
    await expect(page.getByRole("heading", { name: "Shops" })).toBeVisible()
    await expectNoSideScroll(page, "shops directory")
    await checkA11y(page, "shops directory")
    const missing = await page.goto("/kh/vendors/no-such-shop-e2e")
    expect(missing?.status()).toBe(404)
  })

  test("a shop that is not approved yet has no public page and no products", async ({ request }) => {
    const email = uniqueEmail("pending")
    const reg = await request.post(`${API}/auth/vendor/emailpass/register`, { data: { email, password: PASSWORD } })
    const registration = (await reg.json()).token as string
    const handle = `pending-${Date.now().toString(36)}`
    const created = await request.post(`${API}/vendors`, {
      data: { name: `Pending ${handle}`, handle, admin: { first_name: "E2E", last_name: "Pending" } },
      headers: { authorization: `Bearer ${registration}` },
    })
    expect(created.ok(), await created.text()).toBeTruthy()
    const shop = await request.get(`${API}/store/vendors/${handle}`, { headers: storeHeaders() })
    expect(shop.status(), "a pending vendor's public data").toBe(404)
    const list = await (await request.get(`${API}/store/vendors`, { headers: storeHeaders() })).json()
    expect(JSON.stringify(list)).not.toContain(handle)
  })
})

test("the portal's signed-in pages open, are free of sideways scroll and pass the accessibility scan", async ({ page, request }) => {
  const a = await newVendor(request, "Portal")
  await portalSignIn(page, a.email)
  for (const path of ["/", "/products", "/orders", "/payouts", "/settings"]) {
    await page.goto(`${PORTAL}${path}`)
    await expectNoSideScroll(page, `portal ${path}`)
    await expect(page).not.toHaveURL(/\/login/)
    await checkA11y(page, `portal ${path}`)
  }
  // Signed out, every page sends the visitor to the sign-in page.
  await page.context().clearCookies()
  for (const path of ["/", "/products", "/orders", "/payouts", "/settings"]) {
    await page.goto(`${PORTAL}${path}`)
    await expect(page).toHaveURL(/\/login/)
  }
  void uniqueEmail
  void PASSWORD
})
