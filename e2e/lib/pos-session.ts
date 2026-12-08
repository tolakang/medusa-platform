import { expect, request as pwRequest, test as base } from "@playwright/test"
import { PORTAL, acceptInvite, adminPost, uniqueEmail } from "./portal"
import { cashierToken } from "./pos-api"

// A signed-in cashier for the till's browser tests (TASKS F-255). The backend limits
// cashier sign-ups to 10 and sign-ins to 20 a minute per address, and every test of a
// run shares one address on the CI stack, so each worker invites ONE cashier, signs in
// once in a browser, and every test starts from that session (cookies only: the till
// keeps no sale in them). Tests that are about signing in use Playwright's own `test`.

export type SharedCashier = {
  id: string
  email: string
  name: string
  /** A backend token, for API calls as this cashier. */
  token: string
  state: Awaited<ReturnType<import("@playwright/test").BrowserContext["storageState"]>>
}

export const test = base.extend<object, { cashier: SharedCashier }>({
  cashier: [
    async ({ browser }, use, workerInfo) => {
      const project = workerInfo.project.use
      const api = await pwRequest.newContext({ ignoreHTTPSErrors: true, extraHTTPHeaders: project.extraHTTPHeaders })
      const email = uniqueEmail("shared")
      const name = "E2E Shared Cashier"
      const { cashier, invite_code } = await adminPost(api, "/admin/pos/cashiers", { name, email })

      const context = await browser.newContext({
        baseURL: project.baseURL,
        ignoreHTTPSErrors: true,
        extraHTTPHeaders: project.extraHTTPHeaders,
        viewport: project.viewport ?? undefined,
        isMobile: project.isMobile,
        hasTouch: project.hasTouch,
        deviceScaleFactor: project.deviceScaleFactor,
      })
      const page = await context.newPage()
      await page.goto(`${PORTAL}/login`)
      await page.getByRole("button", { name: "First time? Set your password" }).click()
      await acceptInvite(page, email, invite_code)
      await expect(page.getByText("Choose a register")).toBeVisible({ timeout: 30_000 })
      const state = await context.storageState()
      await context.close()

      const token = await cashierToken(api, email)
      await api.dispose()
      await use({ id: cashier.id, email, name, token, state })
    },
    { scope: "worker" },
  ],
  storageState: async ({ cashier }, use) => {
    await use(cashier.state)
  },
})
