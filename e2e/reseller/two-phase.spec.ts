import { expect, test } from "@playwright/test"
import { readFileSync, writeFileSync } from "node:fs"
import { PORTAL } from "../lib/portal"
import { PASSWORD, adminGet, adminPost, asSeller, eventually, newSeller, placeSellerOrder, shopUrl, SELLER_HOSTS, toPayWayAt, claimDomain } from "../lib/reseller"
import { PAYWAY, onlyStagingLocal } from "../lib/staging-local"

// Two runbook steps that need something done between two test runs, by
// scripts/staging-local.sh reseller extra payout-check | worker-down:
//   payout day  the commissions are moved into last month in SQL and the payout batch is run once,
//               because it only approves what was recorded before this month
//   worker down the worker is stopped while an order is paid by PayWay's webhook alone
// PHASE=prepare makes the data and writes /e2e/two-phase-<name>.json; PHASE=verify reads it.
test.beforeEach(() => onlyStagingLocal())

const PHASE = process.env.PHASE ?? ""
const STATE = (name: string) => `/e2e/two-phase-${name}.json`

test.describe("payout day", () => {
  test.skip(process.env.TWO_PHASE !== "payout", "run by payout-check")

  test("prepare: two sellers, one order each", async ({ request }) => {
    test.skip(PHASE !== "prepare")
    const a = await newSeller(request, { label: "PayoutA", pick: ["t-shirt"] })
    const b = await newSeller(request, { label: "PayoutB", pick: ["t-shirt"] })
    const oa = await placeSellerOrder(request, a, "t-shirt", 2)
    const ob = await placeSellerOrder(request, b)
    for (const s of [a, b]) {
      await eventually("the commission", async () => (await (await asSeller(request, s).get("/sellers/me/commissions")).json()).commissions.length > 0)
    }
    writeFileSync(STATE("payout"), JSON.stringify({ orderIds: [oa.id, ob.id], a, b }))
  })

  test("verify: the batch approved last month's commissions; the report lists them; paying records the reference; the seller sees it", async ({ page, request }) => {
    test.skip(PHASE !== "verify")
    const s = JSON.parse(readFileSync(STATE("payout"), "utf8"))
    const report = (await adminGet(request, "/admin/seller-payouts")) as { due: { seller_id: string; amount: number }[] }
    for (const key of ["a", "b"] as const) {
      const seller = s[key]
      const mine = (await (await asSeller(request, seller).get("/sellers/me/commissions")).json()).commissions[0]
      expect(mine.status, `${key}'s commission was approved by the batch`).toBe("approved")
      const line = report.due.find((l) => l.seller_id === seller.id)
      expect(line, `${key} is due in the report`).toBeTruthy()
      expect(Number(line!.amount)).toBeCloseTo(Number(mine.amount), 2)
      await adminPost(request, `/admin/sellers/${seller.id}/payouts`, { reference: `TEST-BANK-${key}-${Date.now()}` })
      expect((await (await asSeller(request, seller).get("/sellers/me/commissions")).json()).commissions[0].status).toBe("paid")
    }
    // The seller's portal shows the payout.
    await page.goto(`${PORTAL}/login`)
    await page.locator('input[name="email"]').fill(s.a.email)
    await page.locator('input[name="password"]').fill(PASSWORD)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
    await page.goto(`${PORTAL}/commissions`)
    await expect(page.getByText(/TEST-BANK-a/).locator("visible=true").first()).toBeVisible()
  })
})

test.describe("the worker is down while an order is paid", () => {
  test.skip(process.env.TWO_PHASE !== "worker-down", "run by worker-down")

  test("setup: a seller on its own host with the T-shirt", async ({ request }) => {
    test.skip(PHASE !== "setup")
    const a = await newSeller(request, { label: "Down", pick: ["t-shirt"], domain: SELLER_HOSTS[3] })
    await claimDomain(request, a, SELLER_HOSTS[3])
    const res = await request.post(`${process.env.STOREFRONT_URL}/api/revalidate`, { headers: { "x-revalidate-secret": process.env.REVALIDATE_SECRET ?? "" } })
    expect(res.status()).toBe(200)
    writeFileSync(STATE("worker-down"), JSON.stringify({ a }))
  })

  test("prepare: the buyer pays with PayWay and closes the tab; no order while the worker is down", async ({ page, request }) => {
    test.skip(PHASE !== "prepare")
    test.setTimeout(180_000)
    const { a } = JSON.parse(readFileSync(STATE("worker-down"), "utf8"))
    await toPayWayAt(page, shopUrl(SELLER_HOSTS[3], ""))
    const tran = (await page.locator("code").first().innerText()).trim()
    await page.close()
    const res = await request.post(`${PAYWAY}/decide`, { form: { tran_id: tran, choice: "approve" }, maxRedirects: 0 })
    expect([302, 303]).toContain(res.status())
    await new Promise((r) => setTimeout(r, 8000))
    expect((await (await asSeller(request, a).get("/sellers/me/orders")).json()).orders).toEqual([])
  })

  test("verify: after the worker starts, the order is made and the seller gets its commission", async ({ request }) => {
    test.skip(PHASE !== "verify")
    const { a } = JSON.parse(readFileSync(STATE("worker-down"), "utf8"))
    await eventually("the seller's order after the worker started", async () => (await (await asSeller(request, a).get("/sellers/me/orders")).json()).orders[0], 150)
    await eventually("the commission", async () => (await (await asSeller(request, a).get("/sellers/me/commissions")).json()).commissions[0], 60)
  })
})
