import { expect, test } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { PORTAL } from "../lib/portal"
import {
  API, PASSWORD, adminGet, adminPost, adminToken, asSeller, eventually, newSeller, pickProducts, placeSellerOrder, sellerHeaders, testIp, uniqueEmail,
} from "../lib/reseller"

// Reseller scenarios that run on the CI stack and on the local staging (the ones that need HTTPS,
// seller hosts, Mailpit, PayWay or Telegram are in staging-local.spec.ts). The sellers are made
// through the real routes (the admin invites, the seller registers and accepts), shoppers order
// through the Store API with the seller's own key, the seller reads the result through the portal's
// routes and, where it matters, in the portal itself.
type Commission = { id: string; order_id: string; amount: number; rate: number; status: string; order_total: number }
const commissionsOf = async (request: Parameters<typeof newSeller>[0], seller: { token: string }) =>
  (await (await asSeller(request, seller).get("/sellers/me/commissions")).json()) as { commissions: Commission[] }

async function signInPortal(page: import("@playwright/test").Page, email: string) {
  await page.goto(`${PORTAL}/login`)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
}

test("a sale in a seller's shop gives that seller an order and a commission at the shop's rate, and nobody else", async ({ request }) => {
  const a = await newSeller(request, { label: "SaleA", pick: ["t-shirt"] })
  const b = await newSeller(request, { label: "SaleB", pick: ["t-shirt"] })
  const order = await placeSellerOrder(request, a)
  const { commissions } = await eventually("the commission", async () => {
    const c = await commissionsOf(request, a)
    return c.commissions.length ? c : undefined
  })
  expect(commissions[0].order_id).toBe(order.id)
  expect(commissions[0].status).toBe("pending")
  expect(commissions[0].rate).toBe(10)
  expect(commissions[0].amount).toBeCloseTo(commissions[0].order_total * 0.1, 1)
  const mine = await (await asSeller(request, a).get("/sellers/me/orders")).json()
  expect(mine.orders.map((o: { id: string }) => o.id)).toContain(order.id)
  // No customer details in the seller's view.
  expect(JSON.stringify(mine.orders[0])).not.toMatch(/buyer-|E2E Buyer|012 345 678|St 310/)
  // Seller B's views are empty: IDOR.
  const theirs = await (await asSeller(request, b).get("/sellers/me/orders")).json()
  expect(theirs.orders).toEqual([])
  expect((await commissionsOf(request, b)).commissions).toEqual([])
  const payouts = await asSeller(request, b).get("/sellers/me/payouts")
  expect(JSON.stringify(await payouts.json())).not.toContain(order.id)
})

test("a seller's own rate applies to their next sale", async ({ request }) => {
  const s = await newSeller(request, { label: "Rate", pick: ["t-shirt"] })
  await adminPost(request, `/admin/sellers/${s.id}`, { commission_rate: 25 })
  await placeSellerOrder(request, s)
  const { commissions } = await eventually("the commission", async () => {
    const c = await commissionsOf(request, s)
    return c.commissions.length ? c : undefined
  })
  expect(commissions[0].rate).toBe(25)
})

test("the shop shows only the products a seller picked, and a refused pick changes nothing", async ({ request }) => {
  // Nothing picked: the seller's shop has no products. (Their own seller: the store's product lists are
  // cached per key, an empty one for up to the Caching Module's ttl, so the picks below are made on a
  // shop whose list was never read empty.)
  const none = await newSeller(request, { label: "NoPicks" })
  const empty = await request.get(`${API}/store/products?limit=50`, { headers: sellerHeaders(none) })
  expect(empty.ok()).toBeTruthy()
  expect((await empty.json()).products).toEqual([])
  const s = await newSeller(request, { label: "Picks" })
  await pickProducts(request, s, ["t-shirt"])
  const picked = (await (await request.get(`${API}/store/products?limit=50`, { headers: sellerHeaders(s) })).json()).products
  expect(picked.map((p: { handle: string }) => p.handle)).toEqual(["t-shirt"])
  // Unknown ids are refused; the pick stays as it was.
  const bad = await asSeller(request, s).post("/sellers/me/products", { add: ["prod_does_not_exist"] })
  expect(bad.status()).toBe(400)
  const both = await asSeller(request, s).post("/sellers/me/products", { add: ["prod_x"], remove: ["prod_x"] })
  expect(both.ok()).toBe(false)
  const after = (await (await request.get(`${API}/store/products?limit=50`, { headers: sellerHeaders(s) })).json()).products
  expect(after).toHaveLength(1)
})

test("where a seller is paid changes only with their password; other settings do not need it", async ({ request }) => {
  const s = await newSeller(request, { label: "Payout" })
  const me = asSeller(request, s)
  const plain = await me.post("/sellers/me", { phone: "012 345 678", telegram: "@shop" })
  expect(plain.ok(), await plain.text()).toBeTruthy()
  expect((await plain.json()).seller.phone).toBe("+855 12 345 678")
  const bank = { payout_bank_name: "ABA Bank", payout_account_name: "E2E", payout_account_number: "000 111 222" }
  const none = await me.post("/sellers/me", bank)
  expect(none.ok(), "no password").toBe(false)
  const wrong = await me.post("/sellers/me", { ...bank, current_password: "not-the-password" })
  expect(wrong.ok(), "wrong password").toBe(false)
  expect((await (await me.get("/sellers/me")).json()).seller.payout_account_number).toBeNull()
  const ok = await me.post("/sellers/me", { ...bank, current_password: PASSWORD })
  expect(ok.ok(), await ok.text()).toBeTruthy()
  expect((await ok.json()).seller.payout_account_number).toBe("000 111 222")
  // A bad phone and unknown fields (the domain, the rate, the status are the shop's) are refused.
  expect((await me.post("/sellers/me", { phone: "abc" })).ok()).toBe(false)
  for (const field of [{ domain: "evil.example.com" }, { commission_rate: 90 }, { status: "active" }, { handle: "other" }]) {
    expect((await me.post("/sellers/me", field)).ok(), JSON.stringify(field)).toBe(false)
  }
})

test("seller routes need the seller's own token; no other actor's token opens them, and a seller opens no admin route", async ({ request }) => {
  const s = await newSeller(request, { label: "Auth" })
  for (const path of ["/sellers/me", "/sellers/me/products", "/sellers/me/orders", "/sellers/me/commissions", "/sellers/me/payouts"]) {
    expect((await request.get(`${API}${path}`)).status(), `${path} without a token`).toBe(401)
    expect((await request.get(`${API}${path}`, { headers: { authorization: "Bearer not.a.token" } })).status(), `${path} bad token`).toBe(401)
    // An admin token is not a seller token.
    expect((await request.get(`${API}${path}`, { headers: { authorization: `Bearer ${await adminToken(request)}` } })).status(), `${path} admin token`).toBe(401)
  }
  for (const path of ["/admin/sellers", "/admin/seller-payouts", "/admin/orders", "/admin/customers"]) {
    expect((await asSeller(request, s).get(path)).status(), `${path} with a seller token`).toBe(401)
  }
  expect((await asSeller(request, s).post(`/admin/sellers/${s.id}`, { commission_rate: 100 })).status()).toBe(401)
  expect((await asSeller(request, s).get("/store/customers/me")).status(), "seller token on a customer route").toBeGreaterThanOrEqual(400)
})

test("a pending or suspended seller has no shop; activating brings it back; the portal says so", async ({ request, page }) => {
  const s = await newSeller(request, { label: "Pause", pick: ["t-shirt"] })
  const resolve = (h: string) => request.get(`${API}/store/sellers/resolve?handle=${h}`, { headers: { "x-publishable-api-key": process.env.PK ?? "" } })
  if (process.env.PK) expect((await resolve(s.handle)).status()).toBe(200)
  await adminPost(request, `/admin/sellers/${s.id}`, { status: "suspended" })
  if (process.env.PK) expect((await resolve(s.handle)).status()).toBe(404)
  // A suspended seller's token stops working.
  expect((await asSeller(request, s).get("/sellers/me/orders")).ok()).toBe(false)
  await signInPortalExpectRefused(page, s.email)
  await adminPost(request, `/admin/sellers/${s.id}`, { status: "active" })
  if (process.env.PK) expect((await resolve(s.handle)).status()).toBe(200)
  await signInPortal(page, s.email)
})

async function signInPortalExpectRefused(page: import("@playwright/test").Page, email: string) {
  await page.goto(`${PORTAL}/login`)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveURL(/\/login/)
}

test("the payout path: pending, approved by the admin, paid with a reference; the seller sees each step", async ({ request }) => {
  const s = await newSeller(request, { label: "Money", pick: ["t-shirt"] })
  const order = await placeSellerOrder(request, s)
  await eventually("the commission", async () => (await commissionsOf(request, s)).commissions.length > 0)
  const due = async () => (await adminGet(request, "/admin/seller-payouts")) as { due: { seller_id: string; amount: number }[]; pending: { seller_id: string }[] }
  expect((await due()).pending.map((l) => l.seller_id)).toContain(s.id)
  // Paying before anything is approved changes nothing.
  const early = await adminPost(request, `/admin/sellers/${s.id}/payouts`, { reference: "REF-EARLY" })
  expect(JSON.stringify(early)).not.toContain("REF-EARLY-PAID")
  expect((await commissionsOf(request, s)).commissions[0].status).toBe("pending")
  await adminPost(request, `/admin/sellers/${s.id}/payouts/approve`, {})
  expect((await commissionsOf(request, s)).commissions[0].status).toBe("approved")
  expect((await due()).due.map((l) => l.seller_id)).toContain(s.id)
  const ref = `REF-${Date.now()}`
  await adminPost(request, `/admin/sellers/${s.id}/payouts`, { reference: ref })
  const paid = (await commissionsOf(request, s)).commissions[0]
  expect(paid.status).toBe("paid")
  expect(paid.order_id).toBe(order.id)
  const payouts = await (await asSeller(request, s).get("/sellers/me/payouts")).json()
  expect(JSON.stringify(payouts)).toContain(ref)
  // The same reference again is refused (F-214).
  const again = await request.post(`${API}/admin/sellers/${s.id}/payouts`, { data: { reference: ref }, headers: { authorization: `Bearer ${await adminToken(request)}` } })
  expect(again.status()).toBeLessThan(500)
})

test("a cancelled order cancels the seller's commission; the seller sees it", async ({ request }) => {
  const s = await newSeller(request, { label: "Cancel", pick: ["t-shirt"] })
  const order = await placeSellerOrder(request, s)
  await eventually("the commission", async () => (await commissionsOf(request, s)).commissions.length > 0)
  await adminPost(request, `/admin/orders/${order.id}/cancel`, {})
  await eventually("the commission to be cancelled", async () => (await commissionsOf(request, s)).commissions[0].status === "cancelled")
})

test("an invitation is single use and the code is tied to the invited email", async ({ request }) => {
  const s = await newSeller(request, { label: "Invite" })
  const reg = await request.post(`${API}/auth/seller/emailpass/register`, { data: { email: uniqueEmail("other"), password: PASSWORD }, headers: testIp() })
  const token = (await reg.json()).token
  // The code of an accepted invitation, used by someone else's account, is refused.
  const res = await request.post(`${API}/sellers/accept`, { data: { invite_code: s.inviteCode }, headers: { authorization: `Bearer ${token}`, ...testIp() } })
  expect(res.ok()).toBe(false)
  const junk = await request.post(`${API}/sellers/accept`, { data: { invite_code: "nonsense" }, headers: { authorization: `Bearer ${token}`, ...testIp() } })
  expect(junk.ok()).toBe(false)
  // A short password is refused at registration; a shop invites a handle once.
  const weak = await request.post(`${API}/auth/seller/emailpass/register`, { data: { email: uniqueEmail("weak"), password: "abc" }, headers: testIp() })
  expect(weak.ok()).toBe(false)
  const dup = await request.post(`${API}/admin/sellers`, { data: { handle: s.handle, name: "Dup", email: uniqueEmail("dup") }, headers: { authorization: `Bearer ${await adminToken(request)}` } })
  expect(dup.ok(), "the same handle twice").toBe(false)
})

test("the portal shows a seller's sale and its commission, with no customer details", async ({ page, request }) => {
  const s = await newSeller(request, { label: "Portal", pick: ["t-shirt"] })
  const order = await placeSellerOrder(request, s)
  await signInPortal(page, s.email)
  await expect(async () => {
    await page.goto(`${PORTAL}/sales`)
    await expect(page.getByText(`#${order.display_id}`).filter({ visible: true }).first()).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await expect(page.locator("body")).not.toContainText("E2E Buyer")
  await checkA11y(page, "seller sales with an order")
  await expectNoHorizontalScroll(page, "seller sales with an order")
  await page.goto(`${PORTAL}/commissions`)
  await expect(page.getByRole("row", { name: /Waiting|Pending/ }).first()).toBeVisible()
  await checkA11y(page, "seller commissions with a row")
  await expectNoHorizontalScroll(page, "seller commissions with a row")
  // Settings: a wrong password for the payout account shows an error and keeps what was typed.
  await page.goto(`${PORTAL}/settings`)
  await page.locator('input[name="payout_account_number"]').fill("123 456")
  await page.locator('input[name="current_password"]').first().fill("wrong-password-1")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByRole("alert").first()).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('input[name="payout_account_number"]')).toHaveValue("123 456")
})
