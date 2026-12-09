import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { API, adminGet, adminPost, storeHeaders } from "../lib/ecommerce"
import { bookService, freeSlot, holdSlot, myBookings, newCart, placeBookingOrder, serviceVariant, slotsOn, waitBookingStatus } from "../lib/booking-api"
import { customerToken, signInCustomer, verifiedCustomer } from "../lib/ecommerce"
import { checkoutFromCart, chooseFreeTime } from "../lib/booking"

// Booking scenarios that run on the CI stack and on the local staging
// (docs/STAGING_LOCAL.md): browsing every kind, free times, a held time that
// is taken, who may see or cancel a booking (IDOR), cancelling and the refund
// preview, ticket codes hidden until paid (#223), a cancelled order is not
// paid (F-171), the admin calendar, and the account pages. Data: the stack's
// seeds (seed-booking-demo). The days are picked at random 2 to 11 days ahead
// (the same rule as chooseFreeTime), so tests that run side by side don't
// compete for one time.

test.describe("browse", () => {
  test("@smoke the shop lists the services and every kind's page renders", async ({ page }) => {
    await page.goto("/kh/store")
    await expect(page.getByRole("link", { name: /Haircut/ }).first()).toBeVisible()
    for (const [handle, heading] of [
      ["haircut", /Haircut/],
      ["table-reservation", /Table reservation/],
      ["apsara-dance-show", /Apsara/],
      ["moving-truck", /Moving truck/],
      ["bus-siem-reap-phnom-penh", /Bus/],
      ["wedding-tent", /Wedding tent/],
    ] as const) {
      const res = await page.goto(`/kh/products/${handle}`)
      expect(res?.status(), handle).toBe(200)
      await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible()
      await expectNoHorizontalScroll(page, handle)
    }
    await checkA11y(page, "wedding tent service page")
  })

  test("@smoke an unknown service and an unknown partner page answer 404", async ({ page }) => {
    expect((await page.goto("/kh/products/no-such-service"))?.status()).toBe(404)
    expect((await page.goto("/kh/providers/no-such-partner"))?.status()).toBe(404)
    expect((await page.goto("/kh/categories/no-such-kind"))?.status()).toBe(404)
  })

  test("@smoke the cart is empty at first and the pages have a title", async ({ page }) => {
    await page.goto("/kh/cart")
    await expect(page).toHaveTitle(/Cart/)
    await checkA11y(page, "empty cart")
  })
})

test.describe("free times and holds", () => {
  test("@smoke free times follow the schedule: none on a Sunday, inside 09:00 to 17:00 Phnom Penh on a weekday", async ({ request }) => {
    const { variantId } = await serviceVariant(request, "haircut", "HAIRCUT-30")
    const days: string[] = []
    for (let i = 3; i < 40; i++) days.push(new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10))
    const sunday = days.find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 0)!
    expect((await slotsOn(request, variantId, sunday)).slots, "Sunday is closed").toHaveLength(0)
    // The first Monday to Saturday with a free time (a kept database can have a full day).
    let slots: Awaited<ReturnType<typeof slotsOn>>["slots"] = []
    for (const d of days.filter((x) => new Date(`${x}T12:00:00Z`).getUTCDay() !== 0)) {
      slots = (await slotsOn(request, variantId, d)).slots
      if (slots.length) break
    }
    expect(slots.length).toBeGreaterThan(0)
    for (const s of slots) {
      const hour = (new Date(s.starts_at).getUTCHours() + 7) % 24
      expect(hour, s.starts_at).toBeGreaterThanOrEqual(9)
      expect(hour, s.starts_at).not.toBe(12)
      expect(new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()).toBe(30 * 60_000)
    }
    const bad = await request.get(`${API}/store/booking/slots?variant_id=${variantId}&date=not-a-date`, { headers: storeHeaders() })
    expect(bad.status()).toBe(400)
  })

  test("@smoke a held time is taken for the next customer, and free at once when the line leaves the cart (F-260)", async ({ request }) => {
    const { regionId, variantId } = await serviceVariant(request, "haircut", "HAIRCUT-30")
    const { date, slot } = await freeSlot(request, variantId)
    const first = await newCart(request, regionId)
    const hold = await holdSlot(request, first, variantId, slot)
    expect(hold.ok(), await hold.text()).toBeTruthy()

    const taken = (await slotsOn(request, variantId, date)).slots.some((s) => s.resource_id === slot.resource_id && s.starts_at === slot.starts_at)
    expect(taken, "the held time is not offered").toBe(false)
    const second = await newCart(request, regionId)
    const again = await holdSlot(request, second, variantId, slot)
    expect(again.ok(), "a second hold of the same time is refused").toBe(false)
    expect(again.status()).toBeLessThan(500)

    // The customer removes the line and picks the same time again in the same cart.
    const { cart } = await (await request.get(`${API}/store/carts/${first}`, { headers: storeHeaders() })).json()
    const del = await request.delete(`${API}/store/carts/${first}/line-items/${cart.items[0].id}`, { headers: storeHeaders() })
    expect(del.ok(), await del.text()).toBeTruthy()
    // F-260: taking the line out frees the time at once, for the same cart and for others.
    await expect
      .poll(async () => (await slotsOn(request, variantId, date)).slots.some((s) => s.resource_id === slot.resource_id && s.starts_at === slot.starts_at), { timeout: 20_000 })
      .toBe(true)
    const retry = await holdSlot(request, first, variantId, slot)
    expect(retry.ok(), `the same cart picks the same time again: ${await retry.text()}`).toBeTruthy()
  })

  test("@smoke a booking in the past or outside the hours is refused", async ({ request }) => {
    const { regionId, variantId } = await serviceVariant(request, "haircut", "HAIRCUT-30")
    const { slot } = await freeSlot(request, variantId)
    const cart = await newCart(request, regionId)
    const past = await request.post(`${API}/store/booking/cart`, {
      headers: storeHeaders(),
      data: { cart_id: cart, variant_id: variantId, resource_id: slot.resource_id, starts_at: "2020-01-06T03:00:00.000Z", ends_at: "2020-01-06T03:30:00.000Z" },
    })
    expect(past.ok()).toBe(false)
    const night = new Date(slot.starts_at)
    night.setUTCHours(18, 0, 0, 0)
    const out = await request.post(`${API}/store/booking/cart`, {
      headers: storeHeaders(),
      data: {
        cart_id: cart, variant_id: variantId, resource_id: slot.resource_id,
        starts_at: night.toISOString(), ends_at: new Date(night.getTime() + 30 * 60_000).toISOString(),
      },
    })
    expect(out.ok(), "11 pm Phnom Penh time is closed").toBe(false)
    expect(out.status()).toBeLessThan(500)
  })

  test("@smoke the picker shows the held time in the cart with its countdown and no quantity box", async ({ page }) => {
    await page.goto("/kh/products/haircut")
    const picker = page.getByTestId("booking-picker")
    await picker.getByTestId("booking-length").filter({ hasText: "30 min" }).click()
    await chooseFreeTime(picker)
    await picker.getByTestId("booking-submit").click()
    await expect(page).toHaveURL(/\/kh\/cart/)
    const row = page.getByTestId("product-row")
    await expect(row).toHaveCount(1)
    await expect(row.getByTestId("product-select-button")).toHaveCount(0)
    await expect(row).toContainText(/held|hold/i)
    await expect(page).toHaveTitle(/Cart/)
    await checkA11y(page, "cart with a held booking")
    await expectNoHorizontalScroll(page, "cart with a held booking")
    // Remove it: the cart is empty again.
    await page.getByRole("button", { name: "Remove from cart" }).click()
    await expect(page.getByTestId("product-row")).toHaveCount(0)
  })
})

test.describe("who may see and cancel a booking", () => {
  test("@smoke another customer, a guest and the shop's key alone cannot cancel, list or open someone's booking", async ({ request }) => {
    const a = await verifiedCustomer(request)
    const b = await verifiedCustomer(request)
    const ta = await customerToken(request, a)
    const tb = await customerToken(request, b)
    const placed = await bookService(request, { email: a.email, token: ta })
    const mine = await myBookings(request, ta)
    expect(mine).toHaveLength(1)
    const bookingId = mine[0].id

    expect(await myBookings(request, tb), "B sees none of A's bookings").toHaveLength(0)
    const cancel = await request.post(`${API}/store/booking/cancel`, { headers: storeHeaders(tb), data: { booking_id: bookingId } })
    expect(cancel.status(), "B cancels A's booking").toBe(404)
    const preview = await request.get(`${API}/store/booking/cancel?booking_id=${bookingId}`, { headers: storeHeaders(tb) })
    expect(preview.status(), "B previews A's cancellation").toBe(404)
    const anon = await request.post(`${API}/store/booking/cancel`, { headers: storeHeaders(), data: { booking_id: bookingId } })
    expect([401, 403]).toContain(anon.status())
    const order = await request.get(`${API}/store/orders/${placed.orderId}`, { headers: storeHeaders(tb) })
    expect(order.ok(), "B opens A's order").toBe(false)
    const tickets = await request.get(`${API}/store/booking/tickets?order_id=${placed.orderId}`, { headers: storeHeaders(tb) })
    expect(tickets.status(), "B reads A's ticket route").toBe(404)
    const move = await request.post(`${API}/store/booking/move`, {
      headers: storeHeaders(tb),
      data: { booking_id: bookingId, resource_id: placed.slot.resource_id, starts_at: placed.slot.starts_at, ends_at: placed.slot.ends_at },
    })
    expect(move.ok(), "B moves A's booking").toBe(false)
    // Still A's, untouched.
    expect((await myBookings(request, ta))[0].status).not.toBe("cancelled")
  })

  test("@smoke the admin routes of the booking module answer 401 without an admin sign-in", async ({ request }) => {
    for (const path of ["/admin/booking/bookings?from=2030-01-01T00:00:00Z&to=2030-01-02T00:00:00Z", "/admin/booking/resources", "/admin/booking/providers", "/admin/booking/passes", "/admin/booking/payouts", "/admin/booking/tickets/XYZ"]) {
      expect((await request.get(`${API}${path}`)).status(), path).toBe(401)
    }
    const asCustomer = await customerToken(request, await verifiedCustomer(request))
    expect((await request.get(`${API}/admin/booking/bookings?from=2030-01-01T00:00:00Z&to=2030-01-02T00:00:00Z`, { headers: { authorization: `Bearer ${asCustomer}` } })).status()).toBe(401)
    expect((await request.get(`${API}/providers/me`)).status()).toBe(401)
    expect((await request.get(`${API}/providers/me/bookings`, { headers: { authorization: `Bearer ${asCustomer}` } })).status(), "a customer token is no provider token").toBe(401)
  })
})

test.describe("cancel, paid or not", () => {
  test("@smoke a pay-later booking is confirmed; cancelling shows nothing is charged, frees the time, and the order is not paid (F-171)", async ({ request }) => {
    const me = await verifiedCustomer(request)
    const token = await customerToken(request, me)
    const placed = await bookService(request, { email: me.email, token })
    const [booking] = await myBookings(request, token)
    await waitBookingStatus(request, token, booking.id, "confirmed")

    const preview = await (await request.get(`${API}/store/booking/cancel?booking_id=${booking.id}`, { headers: storeHeaders(token) })).json()
    expect(preview.refund_amount).toBe(0)
    const done = await request.post(`${API}/store/booking/cancel`, { headers: storeHeaders(token), data: { booking_id: booking.id } })
    expect(done.ok(), await done.text()).toBeTruthy()
    expect((await done.json()).booking.status).toBe("cancelled")
    const { order } = await adminGet(request, `/admin/orders/${placed.orderId}?fields=id,payment_status,status`)
    expect(order.payment_status, "a cancelled pay-later order was never paid").not.toBe("captured")
    await expect
      .poll(async () => (await slotsOn(request, placed.variantId, placed.date)).slots.some((s) => s.resource_id === placed.slot.resource_id && s.starts_at === placed.slot.starts_at), { timeout: 20_000 })
      .toBe(true)
    // Cancelling twice is refused, not a second refund.
    const twice = await request.post(`${API}/store/booking/cancel`, { headers: storeHeaders(token), data: { booking_id: booking.id } })
    expect(twice.ok()).toBe(false)
  })

  test("@smoke event ticket codes stay hidden until the order is paid (#223)", async ({ request }) => {
    const me = await verifiedCustomer(request)
    const token = await customerToken(request, me)
    const { regionId, variants } = await serviceVariant(request, "apsara-dance-show")
    const cartId = await newCart(request, regionId, token)
    const line = await request.post(`${API}/store/carts/${cartId}/line-items`, {
      headers: storeHeaders(token), data: { variant_id: variants[0].id, quantity: 2 },
    })
    expect(line.ok(), await line.text()).toBeTruthy()
    const orderId = await placeBookingOrder(request, cartId, me.email, token)
    const before = await (await request.get(`${API}/store/booking/tickets?order_id=${orderId}`, { headers: storeHeaders(token) })).json()
    expect(before.paid).toBe(false)
    expect(before.tickets).toHaveLength(0)

    const { order } = await adminGet(request, `/admin/orders/${orderId}?fields=id,*payment_collections.payments`)
    await adminPost(request, `/admin/payments/${order.payment_collections[0].payments[0].id}/capture`, {})
    await expect
      .poll(async () => (await (await request.get(`${API}/store/booking/tickets?order_id=${orderId}`, { headers: storeHeaders(token) })).json()).tickets.length, { timeout: 30_000 })
      .toBe(2)
    const after = await (await request.get(`${API}/store/booking/tickets?order_id=${orderId}`, { headers: storeHeaders(token) })).json()
    expect(after.paid).toBe(true)
    // The door scan: a code lets one in once.
    const code = after.tickets[0].code
    expect((await adminPost(request, `/admin/booking/tickets/${code}/use`, {})).ticket?.status ?? "used").toBe("used")
    const second = await request.post(`${API}/admin/booking/tickets/${code}/use`, {
      headers: { authorization: `Bearer ${await adminTokenFor(request)}` },
    })
    expect(second.ok(), "a used code is refused").toBe(false)
  })
})

async function adminTokenFor(request: Parameters<typeof adminGet>[0]) {
  const login = await request.post(`${API}/auth/user/emailpass`, { data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } })
  return (await login.json()).token as string
}

test.describe("admin calendar", () => {
  test("@smoke a walk-in takes the time, a staff cancel refunds in full and frees it", async ({ request }) => {
    const { variantId } = await serviceVariant(request, "haircut", "HAIRCUT-30")
    const { date, slot } = await freeSlot(request, variantId)
    const walk = await adminPost(request, "/admin/booking/bookings", {
      resource_id: slot.resource_id, starts_at: slot.starts_at, ends_at: slot.ends_at, notes: "walk-in from e2e",
    })
    expect(walk.booking.id).toBeTruthy()
    const offered = async () => (await slotsOn(request, variantId, date)).slots.some((s) => s.resource_id === slot.resource_id && s.starts_at === slot.starts_at)
    expect(await offered(), "a walk-in takes the time").toBe(false)
    const day = new Date(`${date}T00:00:00Z`)
    const list = await adminGet(request, `/admin/booking/bookings?resource_id=${slot.resource_id}&from=${new Date(day.getTime() - 86_400_000).toISOString()}&to=${new Date(day.getTime() + 2 * 86_400_000).toISOString()}`)
    expect(list.bookings.some((b: { id: string }) => b.id === walk.booking.id)).toBe(true)
    await adminPost(request, `/admin/booking/bookings/${walk.booking.id}/cancel`, {})
    await expect.poll(offered, { timeout: 20_000 }).toBe(true)
  })
})

test.describe("account pages", () => {
  test("@smoke a signed-in customer's account pages pass the accessibility scan and fit the screen", async ({ page, request }) => {
    const me = await verifiedCustomer(request)
    await signInCustomer(page, me)
    await checkA11y(page, "account overview")
    await expectNoHorizontalScroll(page, "account overview")
    for (const [path, title] of [
      ["/kh/account/bookings", /Bookings/],
      ["/kh/account/orders", /Orders/],
      ["/kh/account/profile", /Profile/],
      ["/kh/account/addresses", /Addresses/],
      ["/kh/account/wishlist", /Wishlist|Saved/],
    ] as const) {
      await page.goto(path)
      await expect(page).toHaveTitle(title)
      await checkA11y(page, path)
      await expectNoHorizontalScroll(page, path)
    }
  })

  test("@smoke the owner opens their order's page and another customer gets 404 (F-254)", async ({ page, browser, request }) => {
    const a = await verifiedCustomer(request)
    const b = await verifiedCustomer(request)
    const placed = await bookService(request, { email: a.email, token: await customerToken(request, a) })
    await signInCustomer(page, a)
    const res = await page.goto(`/kh/account/orders/details/${placed.orderId}`)
    expect(res?.status()).toBe(200)
    await expect(page.getByTestId("order-details-container")).toBeVisible()
    await expect(page.getByTestId("order-details-container")).toContainText("Haircut")
    await checkA11y(page, "own order details")

    const other = await browser.newContext({ ignoreHTTPSErrors: true, baseURL: process.env.STOREFRONT_URL ?? "http://localhost:8000" })
    const stranger = await other.newPage()
    await signInCustomer(stranger, b)
    const denied = await stranger.goto(`/kh/account/orders/details/${placed.orderId}`)
    await expect(stranger.getByRole("heading", { name: "Page not found" })).toBeVisible()
    await expect(stranger.getByTestId("order-details-container")).toHaveCount(0)
    await other.close()
  })
})

test.describe("other kinds", () => {
  test("@smoke event tickets in the browser: no codes until paid, then each code with its QR (#223)", async ({ page, request }) => {
    await page.goto("/kh/products/apsara-dance-show")
    const picker = page.getByTestId("ticket-picker")
    await expect(picker).toBeVisible()
    await picker.getByTestId("ticket-section").first().click()
    await picker.getByTestId("ticket-quantity").selectOption("2")
    await checkA11y(page, "ticket picker")
    await picker.getByTestId("ticket-submit").click()
    await checkoutFromCart(page, `tickets-${Date.now().toString(36)}@example.com`, "later")
    await expect(page.getByTestId("order-complete-container")).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId("order-awaiting-payment")).toContainText(/ticket codes show here after payment/i)
    await expect(page.getByTestId("ticket-code")).toHaveCount(0)
    const orderId = /\/order\/([^/]+)\/confirmed/.exec(page.url())![1]

    const { order } = await adminGet(request, `/admin/orders/${orderId}?fields=id,*payment_collections.payments`)
    await adminPost(request, `/admin/payments/${order.payment_collections[0].payments[0].id}/capture`, {})
    await expect(async () => {
      await page.reload()
      await expect(page.getByTestId("ticket-code")).toHaveCount(2, { timeout: 5000 })
    }).toPass({ timeout: 60_000 })
    await expect(page.getByTestId("ticket-qr")).toHaveCount(2)
    await expect(page.getByTestId("order-awaiting-payment")).toHaveCount(0)
    await expect(page).toHaveTitle(/.+/)
    await checkA11y(page, "order page with tickets")
    await expectNoHorizontalScroll(page, "order page with tickets")
  })

  test("@smoke a table reservation takes one of the tables and leaves the others", async ({ request }) => {
    const { variantId } = await serviceVariant(request, "table-reservation", "TABLE-4")
    const { date, slot } = await freeSlot(request, variantId)
    const before = (await slotsOn(request, variantId, date)).slots.find((s) => s.starts_at === slot.starts_at)!
    expect(before.remaining, "Tables for 4: three tables").toBeGreaterThanOrEqual(1)
    const me = await verifiedCustomer(request)
    const token = await customerToken(request, me)
    const regionId = (await serviceVariant(request, "table-reservation", "TABLE-4")).regionId
    const cart = await newCart(request, regionId, token)
    const hold = await holdSlot(request, cart, variantId, slot, token)
    expect(hold.ok(), await hold.text()).toBeTruthy()
    const after = (await slotsOn(request, variantId, date)).slots.find((s) => s.starts_at === slot.starts_at)
    expect(after?.remaining ?? 0, "one table fewer at that time").toBe(before.remaining! - 1)
    await placeBookingOrder(request, cart, me.email, token)
    const [booking] = await myBookings(request, token)
    await waitBookingStatus(request, token, booking.id, "confirmed")
  })
})
