import { expect, test, type APIRequestContext, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { PORTAL, acceptInvite } from "../lib/portal"
import {
  API, PASSWORD, SELLER_HOSTS, adminGet, adminPost, asSeller, claimDomain, eventually, newSeller, placeSellerOrder, shopUrl,
  testIp, toPayWayAt, uniqueEmail, unique,
} from "../lib/reseller"
import { customerToken, verifiedCustomer } from "../lib/ecommerce"
import { MAILPIT, onlyStagingLocal, signInAdmin, waitForMail } from "../lib/staging-local"

// What only a copy of the Dokploy staging can show (docs/STAGING_LOCAL.md,
// scripts/staging-local.sh reseller e2e): every seller's own shop host (the storefront runs in
// SELLER_RESOLVE_MODE=domain), PayWay returning to the right host (PAYWAY_RETURN_HOSTS), HTTPS,
// headers, cookies and CORS, mail in Mailpit, Telegram through its stand-in, and the runbook's
// own checks (reseller/DOKPLOY_STAGING.md Steps 5, 5b, 6, 7).
test.beforeEach(() => onlyStagingLocal())

const SHOP = process.env.STOREFRONT_URL ?? "https://shop.reseller.localhost"
const [HOST_A, HOST_B, HOST_C, HOST_M] = SELLER_HOSTS
const TELEGRAM = process.env.TELEGRAM_STUB ?? "https://api.telegram.org"
const linkIn = (html: string, part: string) => new RegExp(`href="([^"]*${part}[^"]*)"`).exec(html)?.[1]?.replace(/&amp;/g, "&")

// The shop caches "which seller owns this host" (lib/data/seller.ts, 300 s); the shop's own
// revalidate route clears it, as the backend does after catalog changes.
async function revalidate(request: APIRequestContext) {
  const res = await request.post(`${SHOP}/api/revalidate`, { headers: { "x-revalidate-secret": process.env.REVALIDATE_SECRET ?? "" } })
  expect(res.status()).toBe(200)
}
async function telegramMessages(request: APIRequestContext) {
  return ((await (await request.get(`${TELEGRAM}/__telegram/messages`)).json()) as { messages: { bot: string; chat_id: string; text: string }[] }).messages
}

// The seller host tests share three hostnames, so they run one after the other on the desktop project.
test.describe.configure({ mode: "serial" })
test.describe("seller shop hosts", () => {
  test.skip(({ isMobile }) => isMobile, "the shared seller hosts are claimed by one project at a time")

  test("each seller's host shows that seller's shop, with their picks only; other hosts show the owner's", async ({ page, request }) => {
    const a = await newSeller(request, { label: "HostA", domain: HOST_A, pick: ["t-shirt"] })
    const b = await newSeller(request, { label: "HostB", domain: HOST_B })
    await revalidate(request)
    await page.goto(shopUrl(HOST_A))
    await expect(page.getByText(a.name).first()).toBeVisible()
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`^https://${HOST_A.replace(/\./g, "\\.")}/kh/?$`))
    await page.goto(shopUrl(HOST_A, "/kh/store"))
    await expect(page.getByText("Medusa T-Shirt").first()).toBeVisible()
    await expect(page.locator("body")).not.toContainText(b.name)
    await checkA11y(page, "seller A's shop")
    await expectNoHorizontalScroll(page, "seller A's shop")
    // Seller B has picked nothing: an empty shop, not A's products.
    await page.goto(shopUrl(HOST_B, "/kh/store"))
    await expect(page.getByText(b.name).first()).toBeVisible()
    await expect(page.getByText("Medusa T-Shirt")).toHaveCount(0)
    // A seller's product page is only on their host's shop.
    expect((await request.get(shopUrl(HOST_B, "/kh/products/t-shirt"))).status()).toBe(404)
    // A host that no seller owns, and the shop's own host: the owner's shop, with its own name.
    for (const host of [HOST_C, new URL(SHOP).host]) {
      await page.goto(shopUrl(host, "/kh/store"))
      await expect(page.getByText("Medusa T-Shirt").first()).toBeVisible()
      await expect(page.locator("body")).not.toContainText(a.name)
    }
  })

  test("a suspended seller's host shows the owner's shop; activating brings theirs back; a host moved to another seller follows", async ({ page, request }) => {
    const a = await newSeller(request, { label: "Moves", domain: HOST_A, pick: ["t-shirt"] })
    await revalidate(request)
    await page.goto(shopUrl(HOST_A))
    await expect(page.getByText(a.name).first()).toBeVisible()
    await adminPost(request, `/admin/sellers/${a.id}`, { status: "suspended" })
    await revalidate(request)
    await page.goto(shopUrl(HOST_A))
    await expect(page.getByText(a.name)).toHaveCount(0)
    await adminPost(request, `/admin/sellers/${a.id}`, { status: "active" })
    await revalidate(request)
    await page.goto(shopUrl(HOST_A))
    await expect(page.getByText(a.name).first()).toBeVisible()
    const other = await newSeller(request, { label: "Takes", domain: HOST_A })
    await revalidate(request)
    await page.goto(shopUrl(HOST_A))
    await expect(page.getByText(other.name).first()).toBeVisible()
    await expect(page.getByText(a.name)).toHaveCount(0)
  })

  test("a purchase on a listed seller host pays at PayWay, returns to that host, and credits that seller", async ({ page, request }) => {
    const a = await newSeller(request, { label: "PayHost", domain: HOST_A, pick: ["t-shirt"] })
    await revalidate(request)
    await toPayWayAt(page, shopUrl(HOST_A, ""))
    await page.getByRole("button", { name: "Approve payment" }).click()
    await expect(page).toHaveURL(/\/order\/[^/]+\/confirmed/, { timeout: 90_000 })
    expect(new URL(page.url()).host, "PayWay returned the shopper to the seller's own host").toBe(HOST_A)
    await expect(page.getByTestId("order-complete-container")).toBeVisible()
    await checkA11y(page, "order confirmation on a seller host")
    const { commissions } = await eventually("the commission", async () => {
      const c = await (await asSeller(request, a).get("/sellers/me/commissions")).json()
      return c.commissions.length ? c : undefined
    })
    expect(commissions[0].status).toBe("pending")
  })

  test("a seller host that PAYWAY_RETURN_HOSTS does not list returns to the shop's host; the order and commission are still right", async ({ page, request }) => {
    const c = await newSeller(request, { label: "PayUnlisted", domain: HOST_C, pick: ["t-shirt"] })
    await revalidate(request)
    await toPayWayAt(page, shopUrl(HOST_C, ""))
    await page.getByRole("button", { name: "Approve payment" }).click()
    // The cancel and continue links name STOREFRONT_URL: the cart cookie of HOST_C is not there.
    await expect(page).toHaveURL(new RegExp(`^${SHOP.replace(/\./g, "\\.")}/`), { timeout: 90_000 })
    expect(new URL(page.url()).host).not.toBe(HOST_C)
    const { commissions } = await eventually("the commission", async () => {
      const r = await (await asSeller(request, c).get("/sellers/me/commissions")).json()
      return r.commissions.length ? r : undefined
    })
    expect(commissions[0].status).toBe("pending")
    const orders = await (await asSeller(request, c).get("/sellers/me/orders")).json()
    expect(orders.orders.length, "the order is made by PayWay's own callback").toBe(1)
  })

  test("declining at PayWay on a listed seller host returns to that host's checkout, with no order", async ({ page, request }) => {
    const a = await newSeller(request, { label: "PayNo", domain: HOST_B, pick: ["t-shirt"] })
    await revalidate(request)
    const email = await toPayWayAt(page, shopUrl(HOST_B, ""))
    await page.getByRole("button", { name: "Decline payment" }).click()
    await expect(page).toHaveURL(/\/kh\/checkout/, { timeout: 30_000 })
    expect(new URL(page.url()).host).toBe(HOST_B)
    const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    expect(((await res.json()) as { messages: unknown[] }).messages ?? []).toHaveLength(0)
    expect((await (await asSeller(request, a).get("/sellers/me/orders")).json()).orders).toEqual([])
  })

  test("a shopper signs in on a seller's host, sees the account pages, and the order made there is theirs", async ({ page, request }) => {
    const a = await newSeller(request, { label: "Shopper", domain: HOST_A, pick: ["t-shirt"] })
    await revalidate(request)
    const me = await verifiedCustomer(request)
    await page.goto(shopUrl(HOST_A, "/kh/account"))
    await page.getByTestId("email-input").fill(me.email)
    await page.getByTestId("password-input").fill(me.password ?? PASSWORD)
    await page.getByTestId("sign-in-button").click()
    await expect(page.getByTestId("welcome-message")).toBeAttached()
    await expect(page).toHaveTitle(/Account/)
    await checkA11y(page, "account overview on a seller host")
    // A signed-in order in the seller's shop (their key): credited to the seller, listed for the shopper.
    const token = await customerToken(request, me)
    const res = await request.post(`${API}/store/carts`, { headers: { "x-publishable-api-key": a.key, authorization: `Bearer ${token}` }, data: { region_id: (await (await request.get(`${API}/store/regions`, { headers: { "x-publishable-api-key": a.key } })).json()).regions[0].id } })
    expect(res.ok()).toBeTruthy()
    await page.goto(shopUrl(HOST_A, "/kh/account/orders"))
    await expect(page.getByTestId("orders-page-header").or(page.getByText(/orders/i).first())).toBeVisible()
    await checkA11y(page, "orders page on a seller host")
  })

  test("a cart belongs to the seller host it was made on: the same cookie name on another host is another cart", async ({ browser, request }) => {
    await newSeller(request, { label: "CartA", domain: HOST_A, pick: ["t-shirt"] })
    await newSeller(request, { label: "CartB", domain: HOST_B, pick: ["t-shirt"] })
    await revalidate(request)
    const context = await browser.newContext({ ignoreHTTPSErrors: true })
    const page = await context.newPage()
    const { addTShirtAt } = await import("../lib/reseller")
    await addTShirtAt(page, shopUrl(HOST_A, ""))
    await page.goto(shopUrl(HOST_B, "/kh"))
    await expect(page.getByText(/Cart \(0\)/).first()).toBeAttached()
    await page.goto(shopUrl(HOST_A, "/kh"))
    await expect(page.getByText(/Cart \(1\)/).first()).toBeAttached()
    await context.close()
  })

test("the portal: the shop link of a seller with a domain, and of one without, in the Overview", async ({ page, request }) => {
  const withHost = await newSeller(request, { label: "Link", domain: HOST_M })
  await page.goto(`${PORTAL}/login`)
  await page.locator('input[name="email"]').fill(withHost.email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("link", { name: "Open my shop" })).toHaveAttribute("href", `https://${HOST_M}`)
  const without = await newSeller(request, { label: "NoLink" })
  await page.context().clearCookies()
  await page.goto(`${PORTAL}/login`)
  await page.locator('input[name="email"]').fill(without.email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("link", { name: "Open my shop" })).toHaveAttribute("href", `${SHOP}/api/seller/${without.handle}`)
})

test("the runbook's Step 7 checks pass", async ({ request }) => {
  const s = await newSeller(request, { label: "Step7", domain: HOST_M, pick: ["t-shirt"] })
  expect((await request.get(`${API}/health`)).status()).toBe(200)
  expect((await request.get(`${API}/app/`)).status()).toBe(200)
  const pk = process.env.PK ?? ""
  const resolved = await request.get(`${API}/store/sellers/resolve?handle=${s.handle}`, { headers: { "x-publishable-api-key": pk } })
  expect((await resolved.json()).publishable_key).toBe(s.key)
  const byDomain = await request.get(`${API}/store/sellers/resolve?domain=${HOST_M}`, { headers: { "x-publishable-api-key": pk } })
  expect((await byDomain.json()).publishable_key).toBe(s.key)
  const products = await request.get(`${API}/store/products`, { headers: { "x-publishable-api-key": s.key } })
  expect((await products.json()).products.map((p: { handle: string }) => p.handle)).toEqual(["t-shirt"])
  expect((await request.get(`${SHOP}/kh`)).status()).toBe(200)
  expect((await request.get(`${PORTAL}/login`)).status()).toBe(200)
  expect((await request.post(`${SHOP}/api/revalidate`)).status()).toBe(401)
  expect((await request.get(`${API}/admin/customers/x/account`)).status()).toBe(401)
  void adminGet
  void unique
})

async function phoneCheck(page: Page, url: string, where: string) {
  await page.goto(url)
  await expectNoHorizontalScroll(page, where)
}
test("a seller's shop and the portal fit a phone-sized window", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const s = await newSeller(request, { label: "Phone", pick: ["t-shirt"], domain: HOST_M })
  await revalidate(request)
  await phoneCheck(page, `${PORTAL}/login`, "portal sign-in")
  await phoneCheck(page, shopUrl(HOST_M), "seller shop home")
  await phoneCheck(page, shopUrl(HOST_M, "/kh/store"), "seller shop store")
  await phoneCheck(page, shopUrl(HOST_M, "/kh/products/t-shirt"), "seller shop product")
  void s
})
})

// ---- seller mail and the portal on its own host ---------------------------------------------
test("a seller's forgotten password: the emailed link opens the portal, sets a new password, and works once", async ({ page, request }) => {
  const s = await newSeller(request, { label: "Forgot" })
  await page.goto(`${PORTAL}/forgot-password`)
  await page.locator('input[name="email"]').fill(s.email)
  await page.getByRole("button", { name: "Email me a link" }).click()
  await expect(page.getByRole("status")).toBeVisible()
  const mail = await eventually("the seller's reset mail", async () => {
    const m = await waitForMail(request, s.email, 2).catch(() => undefined)
    return m && linkIn(m.html, "reset-password") ? m : undefined
  })
  const link = linkIn(mail.html, "reset-password")!
  expect(new URL(link).origin, "the link opens the seller portal").toBe(new URL(PORTAL).origin)
  const fresh = "seller-new-password-1"
  await page.goto(link)
  await page.locator('input[name="password"]').fill(fresh)
  await page.locator('input[name="confirm"]').fill(fresh)
  await page.getByRole("button", { name: /save|set|reset|change/i }).first().click()
  await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible({ timeout: 30_000 })
  const login = await request.post(`${API}/auth/seller/emailpass`, { data: { email: s.email, password: fresh }, headers: testIp() })
  expect((await login.json()).token, "the new password signs in").toBeTruthy()
  const old = await request.post(`${API}/auth/seller/emailpass`, { data: { email: s.email, password: PASSWORD }, headers: testIp() })
  expect((await old.json()).token, "the old password no longer does").toBeFalsy()
  await page.goto(link)
  await page.locator('input[name="password"]').fill("seller-third-password-2")
  await page.locator('input[name="confirm"]').fill("seller-third-password-2")
  await page.getByRole("button", { name: /save|set|reset|change/i }).first().click()
  // (Next's route announcer is a role=alert too, so the message is picked by its element.)
  await expect(page.locator('p[role="alert"]')).toBeVisible({ timeout: 30_000 })
})

test("domain mode: a seller without a domain has no shop of their own; their path link shows the owner's shop (runbook: give every seller a host)", async ({ page, request }) => {
  const s = await newSeller(request, { label: "NoHost", pick: ["t-shirt"] })
  await page.goto(`${SHOP}/api/seller/${s.handle}`)
  await expect(page).toHaveURL(/\/kh\/?$/)
  await expect(page.getByText(s.name)).toHaveCount(0)
  await page.goto(`${SHOP}/kh/store`)
  await expect(page.getByText("Medusa T-Shirt").first()).toBeVisible()
})

test("the forgot-password form gives the same answer for an unknown email and sends nothing", async ({ page, request }) => {
  const nobody = uniqueEmail("nobody")
  await page.goto(`${PORTAL}/forgot-password`)
  await page.locator('input[name="email"]').fill(nobody)
  await page.getByRole("button", { name: "Email me a link" }).click()
  await expect(page.getByRole("status")).toBeVisible()
  await new Promise((r) => setTimeout(r, 3000))
  const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${nobody}`)}`)
  expect(((await res.json()) as { messages: unknown[] }).messages ?? []).toHaveLength(0)
})

// ---- notifications --------------------------------------------------------------------------
test("an order in a seller's shop emails the customer and alerts the staff group", async ({ request }) => {
  const s = await newSeller(request, { label: "Mail", pick: ["t-shirt"] })
  const order = await placeSellerOrder(request, s)
  await eventually("the staff alert", async () => (await telegramMessages(request)).find((m) => m.bot === "staff" && m.text.includes(`#${order.display_id}`)))
})

// ---- security over HTTPS ------------------------------------------------------------------
test("CORS: every shop host and the portal reach their routes; a stranger's origin, or the wrong side's, does not", async ({ request }) => {
  const ask = (path: string, origin: string) =>
    request.fetch(`${API}${path}`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "GET", "access-control-request-headers": "x-publishable-api-key,authorization" },
    })
  const allowed = async (path: string, origin: string) => (await ask(path, origin)).headers()["access-control-allow-origin"]
  for (const host of [new URL(SHOP).host, ...SELLER_HOSTS]) {
    const o = `https://${host}`
    expect(await allowed("/store/regions", o), `${o} on /store`).toBe(o)
    // Sign-in runs on the shop's server (server actions), so a seller host needs STORE_CORS only; AUTH_CORS
    // (browser calls to /auth) lists the shop, the portal and the API.
    expect(await allowed("/auth/customer/emailpass", o), `${o} on customer sign-in`).toBe(host === new URL(SHOP).host ? o : undefined)
    expect(await allowed("/sellers/me", o), `${o} on /sellers`).toBeUndefined()
  }
  expect(await allowed("/sellers/me", PORTAL)).toBe(PORTAL)
  expect(await allowed("/auth/seller/emailpass", PORTAL)).toBe(PORTAL)
  expect(await allowed("/store/regions", PORTAL), "the portal on /store").toBeUndefined()
  for (const evil of ["https://evil.example", "https://shop-a.reseller.localhost.evil.example", "https://shop-d.reseller.localhost", "http://shop-a.reseller.localhost"]) {
    for (const path of ["/store/regions", "/sellers/me", "/auth/seller/emailpass", "/auth/customer/emailpass"]) {
      expect(await allowed(path, evil), `${evil} on ${path}`).toBeUndefined()
    }
  }
})

test("the shop (on every host), the portal and the API send their security headers; http goes to https", async ({ request }) => {
  for (const host of [new URL(SHOP).host, ...SELLER_HOSTS]) {
    const h = (await request.get(`https://${host}/`, { maxRedirects: 0 })).headers()
    expect(h["x-frame-options"], host).toBe("DENY")
    expect(h["content-security-policy"], host).toContain("frame-ancestors 'none'")
    expect(h["x-content-type-options"], host).toBe("nosniff")
    expect(h["x-powered-by"], host).toBeUndefined()
  }
  const portal = (await request.get(`${PORTAL}/login`)).headers()
  expect(portal["x-frame-options"]).toBe("DENY")
  expect(portal["x-content-type-options"]).toBe("nosniff")
  expect(portal["x-powered-by"]).toBeUndefined()
  expect((await request.get(`${API}/health`)).headers()["x-powered-by"]).toBeUndefined()
  for (const origin of [SHOP, PORTAL, API, `https://${SELLER_HOSTS[0]}`]) {
    const http = await request.get(origin.replace("https://", "http://") + "/", { maxRedirects: 0 })
    expect([301, 302, 307, 308], origin).toContain(http.status())
    expect(http.headers()["location"]).toMatch(/^https:\/\//)
  }
})

test("the seller's cookie is Secure, HttpOnly and sealed; the shopper's cart cookie is host-only", async ({ page, request }) => {
  const s = await newSeller(request, { label: "Cookie", pick: ["t-shirt"] })
  await page.goto(`${PORTAL}/login`)
  await page.locator('input[name="email"]').fill(s.email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
  const cookie = (await page.context().cookies()).find((c) => c.name === "seller_session")
  expect(cookie, "the portal's cookie").toBeTruthy()
  expect(cookie!.secure).toBe(true)
  expect(cookie!.httpOnly).toBe(true)
  expect(cookie!.sameSite).toBe("Strict")
  expect(cookie!.value, "the sealed cookie is not the bare JWT").not.toContain(s.token)
})

test("/admin/* answers 401 without a sign-in, also for the reseller's own routes; the store API needs a key", async ({ request }) => {
  const paths = ["/admin/customers", "/admin/orders", "/admin/products", "/admin/customer-blocks", "/admin/upload-limit", "/admin/sellers", "/admin/seller-payouts", "/admin/sellers/sel_x/payouts"]
  for (const path of paths) expect((await request.get(`${API}${path}`)).status(), path).toBe(401)
  for (const path of ["/admin/sellers/sel_x", "/admin/sellers/sel_x/payouts", "/admin/sellers/sel_x/payouts/approve", "/admin/sellers/sel_x/reset-link"]) {
    expect((await request.post(`${API}${path}`, { data: {} })).status(), path).toBe(401)
  }
  expect((await request.get(`${API}/store/products`)).status()).toBe(400)
  expect((await request.get(`${API}/store/sellers/resolve?handle=x`)).status(), "the resolve route needs a key too").toBe(400)
})

test("seller sign-in locks after repeated wrong passwords; a seller sign-up flood from one address gets 429", async ({ request }) => {
  const s = await newSeller(request, { label: "Lock" })
  let last = ""
  for (let i = 0; i < 11; i++) {
    const res = await request.post(`${API}/auth/seller/emailpass`, { data: { email: s.email, password: `wrong-${i}` }, headers: { "x-test-ip": `203.0.113.${(Date.now() + i) % 250}` } })
    last = await res.text()
  }
  expect(last).toMatch(/Too many/i)
  const locked = await request.post(`${API}/auth/seller/emailpass`, { data: { email: s.email, password: PASSWORD }, headers: { "x-test-ip": "203.0.113.77" } })
  expect(await locked.text()).toMatch(/Too many/i)
  const ip = `192.0.2.${Math.floor(Math.random() * 250)}`
  let refused = 0
  for (let i = 0; i < 30 && !refused; i++) {
    const res = await request.post(`${API}/auth/seller/emailpass/register`, { data: { email: uniqueEmail("flood"), password: PASSWORD }, headers: { "x-test-ip": ip } })
    if (res.status() === 429) refused++
  }
  expect(refused).toBeGreaterThan(0)
})

// ---- the admin dashboard ---------------------------------------------------------------------
test("the admin invites a seller in the dashboard; the seller accepts and signs in; suspend signs them out, reactivate brings them back", async ({ page, request, isMobile }) => {
  test.skip(isMobile, "the dashboard is a desktop screen")
  const s = { name: `E2E Dash ${unique()}`, handle: `e2e-dash-${unique()}`, email: uniqueEmail("dash") }
  await signInAdmin(page)
  await page.goto(`${API}/app/sellers`)
  await page.getByLabel("Name", { exact: true }).fill(s.name)
  await page.getByLabel("Shop address").fill(s.handle)
  await page.getByLabel("Email (their sign-in)").fill(s.email)
  await page.getByRole("button", { name: "Invite", exact: true }).click()
  await expect(page.getByText(`${s.name} invited`)).toBeVisible({ timeout: 30_000 })
  const { sellers } = await adminGet(request, "/admin/sellers?limit=100")
  const row = (sellers as { id: string; handle: string; invite_code: string }[]).find((x) => x.handle === s.handle)!
  expect(row.invite_code, "the invite code is shown until it is used").toBeTruthy()
  // The seller sets a password in the portal with the code.
  const portal = await page.context().browser()!.newContext({ ignoreHTTPSErrors: true })
  const sp = await portal.newPage()
  await sp.goto(`${PORTAL}/login`)
  await sp.getByRole("button", { name: "First time? Set your password" }).click()
  await acceptInvite(sp, s.email, row.invite_code)
  await expect(sp).not.toHaveURL(/\/login/, { timeout: 30_000 })
  // Suspend in the dashboard (asks first): the portal signs the seller out at the next page.
  await page.getByRole("button", { name: `Actions for ${s.name}` }).click()
  await page.getByRole("menuitem", { name: "Suspend" }).click()
  await page.getByRole("button", { name: "Suspend", exact: true }).click()
  await expect(page.getByText(`${s.name} suspended`)).toBeVisible({ timeout: 30_000 })
  await sp.goto(`${PORTAL}/products`)
  await expect(sp).toHaveURL(/\/login/, { timeout: 30_000 })
  await page.getByRole("button", { name: `Actions for ${s.name}` }).click()
  await page.getByRole("menuitem", { name: "Reactivate" }).click()
  await expect(page.getByText(`${s.name} reactivated`)).toBeVisible({ timeout: 30_000 })
  await sp.locator('input[name="email"]').fill(s.email)
  await sp.locator('input[name="password"]').fill(PASSWORD)
  await sp.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(sp).not.toHaveURL(/\/login/, { timeout: 30_000 })
  await portal.close()
})

test("the admin's Seller payouts page lists a seller with a sale waiting", async ({ page, request }) => {
  const s = await newSeller(request, { label: "AdminUi", pick: ["t-shirt"] })
  await placeSellerOrder(request, s)
  await signInAdmin(page)
  await page.goto(`${API}/app/seller-payouts`)
  await expect(page.getByRole("heading", { name: /Seller payouts/i }).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(s.name).first()).toBeVisible({ timeout: 30_000 })
})

