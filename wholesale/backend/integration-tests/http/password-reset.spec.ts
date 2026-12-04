import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { PASSWORD_RESET_TEMPLATE } from "@medusa-platform/medusa-core/lib/auth-email"

// Password reset emails (TASKS F-120): before this, wholesale had no
// Notification Module setup and no auth.password_reset subscriber, so a reset
// request sent nothing. Real routes, the core subscriber and the Notification
// Module (notification-local: no Resend key in tests); the links are read
// from the stored notifications, as in Ecommerce's account-auth.spec.ts.
process.env.STOREFRONT_URL = "https://shop.example.com"
process.env.ADMIN_CORS = "https://api.example.com"
process.env.RESEND_FROM_ACCOUNT = "Example Shop <verify@example.com>"
jest.setTimeout(120 * 1000)

const PASSWORD = "first-Password-1"
const NEW_PASSWORD = "second-Password-2"

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("Password reset emails (TASKS F-120)", () => {
      // The link in the newest email of this template to this address.
      const emailLink = async (to: string) => {
        const query = getContainer().resolve(ContainerRegistrationKeys.QUERY)
        for (let i = 0; i < 40; i++) {
          const { data } = await query.graph({
            entity: "notification",
            fields: ["to", "from", "channel", "data", "created_at"],
            filters: { to, template: PASSWORD_RESET_TEMPLATE },
          })
          const latest = data.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]
          const url = (latest?.data as { url?: string } | undefined)?.url
          if (url) {
            expect(latest.channel).toEqual("email")
            expect(latest.from).toEqual("Example Shop <verify@example.com>")
            return new URL(url)
          }
          await new Promise((r) => setTimeout(r, 250))
        }
        return null
      }
      const login = (email: string, password: string) =>
        api.post("/auth/customer/emailpass", { email, password }).catch((e) => e.response)

      it("emails a buyer a reset link that works once", async () => {
        const email = "buyer-reset@example.com"
        await api.post("/auth/customer/emailpass/register", { email, password: PASSWORD })

        const request = await api.post("/auth/customer/emailpass/reset-password", { identifier: email })
        expect(request.status).toBeLessThan(300)
        const link = await emailLink(email)
        expect(link?.origin + link!.pathname).toEqual("https://shop.example.com/reset-password")
        expect(link!.searchParams.get("email")).toEqual(email)
        const token = link!.searchParams.get("token")!

        const update = () =>
          api
            .post(
              "/auth/customer/emailpass/update",
              { email, password: NEW_PASSWORD },
              { headers: { authorization: `Bearer ${token}` } }
            )
            .catch((e) => e.response)
        expect((await update()).status).toEqual(200)
        expect((await login(email, PASSWORD)).status).toEqual(401)
        expect(typeof (await login(email, NEW_PASSWORD)).data.token).toEqual("string")
        // The token works only once.
        expect((await update()).status).toBeGreaterThanOrEqual(400)
      })

      it("answers the same for an unknown email and sends nothing", async () => {
        const email = "nobody@example.com"
        const request = await api.post("/auth/customer/emailpass/reset-password", { identifier: email })
        expect(request.status).toBeLessThan(300)
        await new Promise((r) => setTimeout(r, 1500))
        const query = getContainer().resolve(ContainerRegistrationKeys.QUERY)
        const { data } = await query.graph({
          entity: "notification",
          fields: ["id"],
          filters: { to: email, template: PASSWORD_RESET_TEMPLATE },
        })
        expect(data).toHaveLength(0)
      })

      it("sends admin users to the admin dashboard's reset page", async () => {
        const email = "staff-reset@example.com"
        await api.post("/auth/user/emailpass/register", { email, password: PASSWORD })
        await api.post("/auth/user/emailpass/reset-password", { identifier: email })
        const link = await emailLink(email)
        expect(link?.origin + link!.pathname).toEqual("https://api.example.com/app/reset-password")
      })
    })
  },
})
