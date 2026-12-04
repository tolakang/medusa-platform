import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import { SIGN_IN_LOCKOUT } from "@medusa-platform/medusa-core/api/auth-guards"
import { TELEGRAM_TEXT_TEMPLATE } from "@medusa-platform/medusa-core/lib/telegram/templates"

// Attack alert end to end (TASKS P1-25): the 10th wrong password for one
// account creates one staff Telegram notification (local provider in tests).
jest.setTimeout(120 * 1000)

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("Attack alert over HTTP", () => {
      beforeAll(() => {
        process.env.CLIENT_IP_HEADER = "x-test-ip"
      })
      afterAll(() => {
        delete process.env.CLIENT_IP_HEADER
      })

      it("sends one staff Telegram notification when an account locks", async () => {
        const email = "alert-test@example.com"
        const statuses: number[] = []
        for (let i = 0; i <= SIGN_IN_LOCKOUT.failures; i++) {
          const res = await api
            .post("/auth/user/emailpass", { email, password: "wrong-password-1" }, { headers: { "x-test-ip": "203.0.113.50" } })
            .catch((e) => e.response)
          statuses.push(res.status)
        }
        expect(statuses.slice(-2)).toEqual([401, 429])
        await new Promise((r) => setTimeout(r, 500))
        const sent = await getContainer()
          .resolve(Modules.NOTIFICATION)
          .listNotifications({ channel: "telegram", template: TELEGRAM_TEXT_TEMPLATE })
        expect(sent.map((n) => (n.data as { text?: string })?.text)).toEqual([
          expect.stringContaining(`Account: user:${email}`),
        ])
      })
    })
  },
})
