import { expect, type APIRequestContext, type Page } from "@playwright/test"
import { API, PASSWORD, PORTAL, adminGet, adminPost, uniqueEmail } from "./portal"

// Marketplace helpers (TASKS F-206): vendors, their products and the phone
// width check. Vendors are made through the backend's own routes, the way the
// portal does (register, POST /vendors, confirm the email, admin approval).

// Each API call names its own address (CLIENT_IP_HEADER=x-test-ip on the local staging and the test
// stack): the per-address sign-up and sign-in limits would otherwise count every vendor a test makes
// as one visitor. A stack that does not read the header ignores it.
export const testIp = () => ({ "x-test-ip": `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}` })

export const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

// The page must not scroll sideways (a real bug of this kind was found in the
// POS app). One pixel of rounding is allowed.
export async function expectNoSideScroll(page: Page, where: string) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth, `${where}: page is ${scrollWidth}px wide in a ${clientWidth}px window`).toBeLessThanOrEqual(
    clientWidth + 1,
  )
}

// The link of the "confirm your email" message: the test stack has no mail
// server, so the notification the backend stored is read through the admin API.
export async function verificationLink(request: APIRequestContext, email: string): Promise<URL> {
  for (let i = 0; i < 60; i++) {
    const { notifications } = await adminGet(request, `/admin/notifications?to=${encodeURIComponent(email)}&limit=10`)
    const found = (notifications ?? []).find(
      (n: { template: string; data?: { url?: string } }) => n.template === "auth-verify-email" && n.data?.url,
    )
    if (found) return new URL(found.data.url)
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`no verification email for ${email}`)
}

// Approve a vendor (it must have confirmed its email first).
export async function approveVendor(request: APIRequestContext, email: string) {
  const { vendors } = await adminGet(request, "/admin/vendors?limit=100")
  const vendor = vendors.find((v: { admins?: { email: string }[] }) =>
    (v.admins ?? []).some((a) => a.email.toLowerCase() === email.toLowerCase()),
  )
  expect(vendor, `vendor of ${email} in the admin list`).toBeTruthy()
  await adminPost(request, `/admin/vendors/${vendor.id}`, { status: "active" })
  return vendor.id as string
}

// Publish (approve) the vendor's proposed products; returns id and handle.
export async function publishProducts(request: APIRequestContext, vendorId: string) {
  const { products } = await adminGet(request, `/admin/vendor-products?vendor_id=${vendorId}&status=proposed`)
  const out: { id: string; handle: string; title: string }[] = []
  for (const p of products) {
    await adminPost(request, `/admin/vendor-products/${p.id}/review`, { action: "publish" })
    out.push({ id: p.id, handle: p.handle, title: p.title })
  }
  return out
}

// A vendor made through the API: signed up, email confirmed, approved, with
// one product (price in USD, `stock` in stock) sent for review.
export async function createVendorWithProduct(
  request: APIRequestContext,
  options: { name: string; product: string; stock: number },
) {
  const email = uniqueEmail("vendor")
  const reg = await request.post(`${API}/auth/vendor/emailpass/register`, { data: { email, password: PASSWORD }, headers: testIp() })
  expect(reg.ok(), `vendor register: ${reg.status()}`).toBeTruthy()
  const registration = (await reg.json()).token as string
  const created = await request.post(`${API}/vendors`, {
    data: { name: options.name, admin: { first_name: "E2E", last_name: "Vendor" } },
    headers: { authorization: `Bearer ${registration}`, ...testIp() },
  })
  expect(created.ok(), `POST /vendors: ${created.status()} ${await created.text()}`).toBeTruthy()

  // Sign in: the backend asks for the email's confirmation first.
  const first = await request.post(`${API}/auth/vendor/emailpass`, { data: { email, password: PASSWORD }, headers: testIp() })
  const firstBody = await first.json()
  expect(firstBody.verification_required, "the email must be confirmed first").toBeTruthy()
  const ask = await request.post(`${API}/auth/verification/request`, {
    data: { entity_id: email, entity_type: "email", metadata: { actor: "vendor" } },
    headers: { authorization: `Bearer ${firstBody.token}`, ...testIp() },
  })
  expect(ask.ok(), `verification request: ${ask.status()}`).toBeTruthy()
  const link = await verificationLink(request, email)
  const confirm = await request.post(`${API}/auth/verification/confirm`, { data: { code: link.searchParams.get("token") }, headers: testIp() })
  expect(confirm.ok(), `verification confirm: ${confirm.status()}`).toBeTruthy()

  const vendorId = await approveVendor(request, email)
  const login = await request.post(`${API}/auth/vendor/emailpass`, { data: { email, password: PASSWORD }, headers: testIp() })
  const token = (await login.json()).token as string
  expect(typeof token).toBe("string")
  const product = await request.post(`${API}/vendors/products`, {
    data: {
      title: options.product,
      status: "proposed",
      options: [{ title: "Default", values: ["Default"] }],
      variants: [
        {
          title: "Default",
          manage_inventory: true,
          options: { Default: "Default" },
          prices: [{ amount: 9.5, currency_code: "usd" }],
        },
      ],
      additional_data: { stock_quantity: options.stock },
    },
    headers: { authorization: `Bearer ${token}` },
  })
  expect(product.ok(), `POST /vendors/products: ${product.status()} ${await product.text()}`).toBeTruthy()
  const [published] = await publishProducts(request, vendorId)
  return { email, vendorId, token, product: published }
}

// Sign a vendor in on the portal.
export async function portalSignIn(page: Page, email: string) {
  await page.goto(`${PORTAL}/login`)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page.getByText("Orders to fulfil")).toBeVisible({ timeout: 30_000 })
}
