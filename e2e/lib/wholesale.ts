import { expect, type APIRequestContext, type Page } from "@playwright/test"

// Shared by the wholesale storefront tests (TASKS T-06b, F-242). The shop needs
// a signed-in buyer who is a company employee, so tests make one through the
// API first, as scripts/test/smoke/wholesale.mjs does: register, create the
// customer, then the admin creates the company and adds the employee.
export const API = process.env.ADMIN_URL ?? "http://backend:9000"
export const PK = "pk_e2e_wholesale"

export type Buyer = {
  email: string
  password: string
  customerId: string
  companyId: string | null
  adminHeaders: Record<string, string>
}

// The backend limits sign-up per IP (10 a minute); the test stack reads the
// caller's IP from x-test-ip (docker-compose.test.yml CLIENT_IP_HEADER), so
// each API call comes from its own made-up address.
let nextIp = Math.floor(Math.random() * 60000)
const testIp = () => ({
  "x-test-ip": `198.18.${Math.floor(++nextIp / 250) % 250}.${(nextIp % 250) + 1}`,
})

async function post(
  request: APIRequestContext,
  path: string,
  data: object,
  headers: Record<string, string> = {},
) {
  const res = await request.post(API + path, { data, headers: { ...testIp(), ...headers } })
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
  return res.json()
}

export async function adminHeaders(request: APIRequestContext) {
  const { token } = await post(request, "/auth/user/emailpass", {
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  })
  return { authorization: `Bearer ${token}` }
}

/**
 * A registered customer. `company: false` stops before the company (a sign-up
 * whose company step failed); `companyId` joins that company as an employee;
 * otherwise a new company is made and this customer is its (admin) employee.
 */
export async function makeBuyer(
  request: APIRequestContext,
  options: {
    company?: boolean
    companyId?: string
    isAdmin?: boolean
    emailPrefix?: string
    companyName?: string
    adminApproved?: boolean
  } = {},
): Promise<Buyer> {
  const email = `${options.emailPrefix ?? "e2e"}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@b2b.test`
  const password = "e2e-password"
  const { token: reg } = await post(request, "/auth/customer/emailpass/register", { email, password })
  const { customer } = await post(
    request,
    "/store/customers",
    { email, first_name: "E2E", last_name: "Buyer" },
    { authorization: `Bearer ${reg}`, "x-publishable-api-key": PK },
  )
  const admin = await adminHeaders(request)
  let companyId: string | null = options.companyId ?? null
  if (options.company !== false) {
    if (!companyId) {
      const {
        companies: [company],
      } = await post(
        request,
        "/admin/companies",
        { name: options.companyName ?? "E2E Trading", email, currency_code: "eur" },
        admin,
      )
      companyId = company.id
    }
    await post(
      request,
      `/admin/companies/${companyId}/employees`,
      { customer_id: customer.id, ...(options.isAdmin ? { is_admin: true } : {}) },
      admin,
    )
  }
  return { email, password, customerId: customer.id, companyId, adminHeaders: admin }
}

export async function signIn(page: Page, buyer: Pick<Buyer, "email" | "password">) {
  await page.goto("/de/account")
  await page.getByTestId("email-input").fill(buyer.email)
  await page.getByTestId("password-input").fill(buyer.password)
  await page.getByTestId("sign-in-button").click()
  await expect(page.getByTestId("login-page")).toHaveCount(0)
}
