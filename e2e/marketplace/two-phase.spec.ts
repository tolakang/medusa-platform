import { expect, test } from "@playwright/test"
import { readFileSync, writeFileSync } from "node:fs"
import { adminGet, adminPost, asVendor, eventually, newVendor, placeOrder, toPayWay, vendorOrders } from "../lib/marketplace"
import { PAYWAY, onlyStagingLocal } from "../lib/staging-local"
import { PORTAL } from "../lib/portal"
import { portalSignIn } from "../lib/vendor"

// Two runbook steps that need something done between two test runs, by
// scripts/staging-local.sh marketplace payout-check and worker-down (the
// category.sh functions cat_payout and cat_worker_down):
//   6.F  the payout job (the commissions are moved into last month in SQL and the job is run
//        once, because it only pays what was recorded before the 1st)
//   6.H  the worker is stopped while an order is paid by PayWay's webhook alone
// PHASE=prepare makes the data and writes /e2e/two-phase-<name>.json; PHASE=verify reads it.
test.beforeEach(() => onlyStagingLocal())

const PHASE = process.env.PHASE ?? ""
const STATE = (name: string) => `/e2e/two-phase-${name}.json`

test.describe("6.F payouts", () => {
  test.skip(process.env.TWO_PHASE !== "payout", "run by payout-check")

  test("prepare: two vendors, one order, both fulfilled, payment captured", async ({ request }) => {
    test.skip(PHASE !== "prepare")
    const a = await newVendor(request, "PayoutA")
    const b = await newVendor(request, "PayoutB")
    const { orderId } = await placeOrder(request, [{ handle: a.product.handle, quantity: 2 }, { handle: b.product.handle }])
    for (const v of [a, b]) {
      const o = (await vendorOrders(request, v)).orders[0]
      const done = await asVendor(request, v).post(`/vendors/me/orders/${o.id}/fulfillments`, {})
      expect(done.ok(), await done.text()).toBeTruthy()
    }
    const { order } = await adminGet(request, `/admin/orders/${orderId}?fields=id,*payment_collections.payments`)
    const payment = order.payment_collections[0].payments[0]
    await adminPost(request, `/admin/payments/${payment.id}/capture`, {})
    const childIds = [(await vendorOrders(request, a)).orders[0].id, (await vendorOrders(request, b)).orders[0].id]
    writeFileSync(STATE("payout"), JSON.stringify({ orderId, childIds, a: { id: a.vendorId, email: a.email, token: a.token }, b: { id: b.vendorId, email: b.email, token: b.token } }))
  })

  test("verify: one payout per vendor, equal to the child order's total minus the commission; Mark paid shows in the portal", async ({ page, request }) => {
    test.skip(PHASE !== "verify")
    const s = JSON.parse(readFileSync(STATE("payout"), "utf8"))
    const period = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7)
    for (const key of ["a", "b"] as const) {
      const vendor = s[key]
      const { vendor_payouts } = await adminGet(request, `/admin/vendor-payouts?vendor_id=${vendor.id}`)
      expect(vendor_payouts, `a payout for ${key}`).toHaveLength(1)
      const payout = vendor_payouts[0]
      expect(payout.period).toBe(period)
      expect(payout.status).toBe("pending")
      const { vendor_commissions } = await adminGet(request, `/admin/vendor-commissions?vendor_id=${vendor.id}`)
      const c = vendor_commissions[0]
      const child = (await vendorOrders(request, vendor)).orders[0]
      expect(Number(payout.amount)).toBeCloseTo(Number(child.total) - Number(c.amount), 2)
      // The admin records the bank transfer.
      const paid = await adminPost(request, `/admin/vendor-payouts/${payout.id}/pay`, { reference: `TEST-BANK-${key}` })
      expect(paid.vendor_payout.status).toBe("paid")
    }
    await portalSignIn(page, s.a.email)
    await page.goto(`${PORTAL}/payouts`)
    await expect(page.getByText("TEST-BANK-a").locator("visible=true").first()).toBeVisible()
    await expect(page.getByText(/Paid /).locator("visible=true").first()).toBeVisible()
  })
})

test.describe("6.H the worker is down while an order is paid", () => {
  test.skip(process.env.TWO_PHASE !== "worker-down", "run by worker-down")

  test("setup: two active vendors with a product each (needs the worker for the mails)", async ({ request }) => {
    test.skip(PHASE !== "setup")
    const a = await newVendor(request, "DownA")
    const b = await newVendor(request, "DownB")
    writeFileSync(STATE("worker-down"), JSON.stringify({ a, b }))
  })

  test("prepare: the buyer pays with PayWay and closes the tab; nothing is made while the worker is down", async ({ page, request }) => {
    test.skip(PHASE !== "prepare")
    test.setTimeout(180_000)
    const { a, b } = JSON.parse(readFileSync(STATE("worker-down"), "utf8"))
    const email = await toPayWay(page, [a.product.handle, b.product.handle])
    const tran = (await page.locator("code").first().innerText()).trim()
    await page.close()
    const res = await request.post(`${PAYWAY}/decide`, { form: { tran_id: tran, choice: "approve" }, maxRedirects: 0 })
    expect([302, 303]).toContain(res.status())
    // The webhook only queues an event (Medusa's payment webhook is processed by a subscriber on the
    // worker), so with the worker down the order is not even made yet.
    // No vendor order yet: the event waits for the worker.
    await new Promise((r) => setTimeout(r, 8000))
    expect((await vendorOrders(request, a)).count).toBe(0)
    expect((await vendorOrders(request, b)).count).toBe(0)
    writeFileSync(STATE("worker-down"), JSON.stringify({ a, b }))
  })

  test("verify: after the worker starts, the queued payment event is processed and each vendor gets its own order and the commission is recorded", async ({ request }) => {
    test.skip(PHASE !== "verify")
    const s = JSON.parse(readFileSync(STATE("worker-down"), "utf8"))
    s.a.id = s.a.vendorId; s.b.id = s.b.vendorId
    s.a.title = s.a.product.title; s.b.title = s.b.product.title
    const own = await eventually("a's order after the worker started", async () => (await vendorOrders(request, s.a)).orders[0], 150)
    expect(own.items.map((i: { title: string }) => i.title)).toEqual([s.a.title])
    const other = await eventually("b's order", async () => (await vendorOrders(request, s.b)).orders[0], 60)
    expect(other.items.map((i: { title: string }) => i.title)).toEqual([s.b.title])
    for (const v of [s.a, s.b]) {
      const { vendor_commissions } = await adminGet(request, `/admin/vendor-commissions?vendor_id=${v.id}`)
      expect(vendor_commissions).toHaveLength(1)
    }
  })
})
