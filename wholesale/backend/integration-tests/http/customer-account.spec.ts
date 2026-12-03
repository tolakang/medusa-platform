import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import jwt from "jsonwebtoken"

// Admin customer tools (TASKS P1-26): the Sign-in card's data, a reset link,
// marking the email verified, and refusing to delete a customer with orders.
jest.setTimeout(120 * 1000)

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("Customer account tools (TASKS P1-26)", () => {
      const call = (method: "get" | "post" | "delete", path: string, headers: object, body?: object) =>
        (method === "post" ? api.post(path, body ?? {}, { headers }) : api[method](path, { headers }))
          .then((r) => ({ status: r.status, data: r.data }))
          .catch((e) => ({ status: e.response.status, data: e.response.data }))

      async function setup() {
        const container = getContainer()
        const auth = container.resolve(Modules.AUTH)
        const user = await container.resolve(Modules.USER).createUsers({ email: "staff@example.com" })
        const userIdentity = await auth.createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: "staff@example.com" }],
          app_metadata: { user_id: user.id },
        })
        const admin = {
          authorization: `Bearer ${jwt.sign(
            { actor_id: user.id, actor_type: "user", auth_identity_id: userIdentity.id },
            "supersecret",
            { expiresIn: "1d" }
          )}`,
        }
        const customers = container.resolve(Modules.CUSTOMER)
        const email = "Dara_Lee@Example.com"
        const withPassword = await customers.createCustomers({ email, has_account: true })
        const identity = await auth.createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: email }],
          app_metadata: { customer_id: withPassword.id },
        })
        // Same email but "_" as a LIKE wildcard: must not be taken for Dara's login.
        await auth.createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: "DaraXLee@Example.com" }],
          app_metadata: { customer_id: "cus_other" },
        })
        const withGoogle = await customers.createCustomers({ email: "g@example.com", has_account: true })
        await auth.createAuthIdentities({
          provider_identities: [{ provider: "google", entity_id: "google-sub-1" }],
          app_metadata: { customer_id: withGoogle.id },
        })
        const guest = await customers.createCustomers({ email: "guest@example.com", has_account: false })
        return { container, admin, email, identity, withPassword, withGoogle, guest }
      }

      it("shows how a customer signs in, sends a reset link and marks the email verified", async () => {
        const { container, admin, email, identity, withPassword, withGoogle, guest } = await setup()
        const path = (id: string) => `/admin/customers/${id}/account`

        let res = await call("get", path(withPassword.id), admin)
        expect([res.status, res.data.account]).toEqual([
          200,
          expect.objectContaining({ sign_in: "password", login: email, email_verified: false, verification_required: expect.any(Boolean) }),
        ])
        expect(res.data.account.auth_identity_id).toBeUndefined()

        expect((await call("post", `${path(withPassword.id)}/reset-password`, admin)).status).toBe(201)

        res = await call("post", `${path(withPassword.id)}/verify-email`, admin)
        expect([res.status, res.data]).toEqual([200, { email_verified: true }])
        const checks = await container.resolve(Modules.AUTH).listAuthVerifications({ auth_identity_id: identity.id })
        expect(checks.some((c) => !!c.verified_at)).toBe(true)
        expect((await call("get", path(withPassword.id), admin)).data.account.email_verified).toBe(true)
        // A second click changes nothing.
        expect((await call("post", `${path(withPassword.id)}/verify-email`, admin)).status).toBe(200)

        res = await call("get", path(withGoogle.id), admin)
        expect(res.data.account).toEqual(expect.objectContaining({ sign_in: "google", email_verified: null }))
        for (const action of ["reset-password", "verify-email"]) {
          res = await call("post", `${path(withGoogle.id)}/${action}`, admin)
          expect([res.status, res.data.message]).toEqual([400, "This customer signs in without a password."])
        }

        res = await call("get", path(guest.id), admin)
        expect(res.data.account).toEqual(expect.objectContaining({ has_account: false, sign_in: null }))
        expect((await call("get", path("cus_missing"), admin)).status).toBe(404)
        expect((await call("get", path(withPassword.id), {})).status).toBe(401)
      })

      it("refuses to delete a customer with orders, and deletes one without", async () => {
        const { container, admin, withPassword, guest } = await setup()
        await container.resolve(Modules.ORDER).createOrders({
          currency_code: "usd",
          email: guest.email!,
          customer_id: guest.id,
        })
        let res = await call("delete", `/admin/customers/${guest.id}`, admin)
        expect([res.status, res.data.message]).toEqual([409, expect.stringMatching(/Block them instead/)])
        res = await call("delete", `/admin/customers/${withPassword.id}`, admin)
        expect(res.status).toBe(200)
        // The block route under the same path isn't caught by the guard.
        expect((await call("delete", `/admin/customers/${guest.id}/block`, admin)).status).toBe(200)
      })
    })
  },
})
