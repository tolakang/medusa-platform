import { expect, test, type APIRequestContext, type Page } from "@playwright/test"
import { API } from "./wholesale"

// Helpers for the tests that need the local staging's extras: Mailpit (the
// reset email), the PayWay stand-in and HTTPS (docs/STAGING_LOCAL.md). They
// run only with E2E_TARGET=staging-local (scripts/staging-local.sh <category> e2e).
export const isStagingLocal = process.env.E2E_TARGET === "staging-local"
export const MAILPIT = process.env.MAILPIT_URL ?? "http://mailpit:8025"
export const PAYWAY = process.env.PAYWAY_URL ?? "https://payway.wholesale.localhost"

export function onlyStagingLocal() {
  test.skip(!isStagingLocal, "needs the local staging (scripts/staging-local.sh wholesale e2e)")
}

type MailpitMessage = { ID: string; Subject: string; To: { Address: string }[] }

/** The newest Mailpit message to `to`, waiting up to `seconds` for it. */
export async function waitForMail(request: APIRequestContext, to: string, seconds = 30) {
  for (let i = 0; i < seconds * 2; i++) {
    const res = await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)
    if (res.ok()) {
      const { messages } = (await res.json()) as { messages: MailpitMessage[] }
      if (messages?.length) {
        const message = messages[0]
        const full = await (await request.get(`${MAILPIT}/api/v1/message/${message.ID}`)).json()
        return { id: message.ID, subject: message.Subject, html: String(full.HTML ?? ""), text: String(full.Text ?? "") }
      }
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`no mail to ${to} in Mailpit after ${seconds} s`)
}

/** Signs the admin into the dashboard (/app) in the browser. */
export async function signInAdmin(page: Page) {
  await page.goto(`${API}/app/login`)
  await page.locator('input[name="email"]').fill(process.env.ADMIN_EMAIL ?? "")
  await page.locator('input[name="password"]').fill(process.env.ADMIN_PASSWORD ?? "")
  await page.getByRole("button", { name: "Continue with Email" }).click()
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
}
