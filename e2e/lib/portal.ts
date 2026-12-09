import { expect, type APIRequestContext, type Page } from "@playwright/test"

// Shared helpers for the portal and POS app journeys (TASKS T-06c). The app
// runs in the storefront's network (PORTAL_URL, http://localhost:3000); the
// backend is ADMIN_URL. Admin user: scripts/test/lib/stack.sh via e2e.sh.

export const PORTAL = process.env.PORTAL_URL ?? "http://localhost:3000"
export const API = process.env.ADMIN_URL ?? "http://backend:9000"
export const PASSWORD = "e2e-password-1"

export const uniqueEmail = (who: string) =>
  `e2e-${who}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`

// One sign-in per worker: the backend limits admin sign-ins per IP, and a
// test makes several admin calls.
let cachedToken: string | undefined
export async function adminToken(request: APIRequestContext): Promise<string> {
  if (cachedToken) return cachedToken
  const login = await request.post(`${API}/auth/user/emailpass`, {
    data: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD },
  })
  expect(login.ok(), `admin sign-in: ${login.status()}`).toBeTruthy()
  cachedToken = (await login.json()).token
  return cachedToken as string
}

// GET from the backend as the admin; returns the JSON body.
export async function adminGet(request: APIRequestContext, path: string) {
  const res = await request.get(API + path, { headers: { authorization: `Bearer ${await adminToken(request)}` } })
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
  return res.json()
}

// POST to the backend as the admin; returns the JSON body.
export async function adminPost(request: APIRequestContext, path: string, data: object) {
  const token = await adminToken(request)
  const res = await request.post(API + path, {
    data,
    headers: { authorization: `Bearer ${token}` },
  })
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy()
  return res.json()
}

// Fill the invite form (email, password twice, invite code) and submit it.
// The caller checks where it lands.
export async function acceptInvite(page: Page, email: string, inviteCode: string) {
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.locator('input[name="confirm"]').fill(PASSWORD)
  await page.locator('input[name="invite_code"]').fill(inviteCode)
  await page.locator('button[type="submit"]').click()
}
