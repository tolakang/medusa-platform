import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { createDefaultsWorkflow } from "@medusajs/medusa/core-flows"
import jwt from "jsonwebtoken"

// Medusa's POST /store/orders/:id/transfer/* routes never check that the caller
// may see the order: `request` answered any signed-in customer with the whole
// order (email, address, phone). All four answer 404 now, for everyone
// (packages/medusa-core/src/api/order-access.ts `orderTransferRoutes`, audit
// ecommerce-A EA1, TASKS F-134). Customer tokens as in order-access.spec.ts.
jest.setTimeout(120 * 1000)

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("Store order transfer is refused", () => {
      const setup = async () => {
        const container = getContainer()
        await createDefaultsWorkflow(container).run()
        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const {
          data: [key],
        } = await query.graph({ entity: "api_key", fields: ["token"], filters: { type: "publishable" } })
        const pk = { "x-publishable-api-key": key.token }
        const customers = container.resolve(Modules.CUSTOMER)
        const auth = container.resolve(Modules.AUTH)
        const tokenFor = async (email: string) => {
          const customer = await customers.createCustomers({ email, has_account: true })
          const identity = await auth.createAuthIdentities({
            provider_identities: [{ provider: "emailpass", entity_id: email }],
            app_metadata: { customer_id: customer.id },
          })
          const token = jwt.sign(
            { actor_id: customer.id, actor_type: "customer", auth_identity_id: identity.id },
            "supersecret",
            { expiresIn: "1d" }
          )
          return { customer, headers: { ...pk, authorization: `Bearer ${token}` } }
        }
        const owner = await tokenFor("owner@example.com")
        const other = await tokenFor("other@example.com")
        const [order] = await container.resolve(Modules.ORDER).createOrders([
          {
            currency_code: "usd",
            customer_id: owner.customer.id,
            email: "owner@example.com",
            items: [{ title: "Medusa Shorts", quantity: 1, unit_price: 15 }],
            shipping_address: {
              first_name: "Test",
              address_1: "Sihanouk Blvd",
              city: "Phnom Penh",
              country_code: "kh",
              phone: "012 345 678",
            },
          },
        ])
        return { order, pk, owner, other }
      }

      it("answers 404 to another signed-in customer on request, with nothing about the order", async () => {
        const { order, other } = await setup()
        const res = await api
          .post(`/store/orders/${order.id}/transfer/request`, { description: "x" }, { headers: other.headers })
          .catch((e) => e.response)
        expect(res.status).toEqual(404)
        expect(JSON.stringify(res.data)).not.toMatch(/owner@example\.com|Sihanouk|012 345 678/)
      })

      it("answers 404 on every transfer route, for the owner, other customers and guests", async () => {
        const { order, pk, owner, other } = await setup()
        // Medusa validates the body first (strict), so send each route's own.
        const bodies: Record<string, object> = {
          request: { description: "x" },
          cancel: {},
          accept: { token: "x" },
          decline: { token: "x" },
        }
        for (const action of Object.keys(bodies)) {
          for (const headers of [owner.headers, other.headers, pk]) {
            const res = await api
              .post(`/store/orders/${order.id}/transfer/${action}`, bodies[action], { headers })
              .catch((e) => e.response)
            // Medusa's own authenticate answers a guest 401 on request and
            // cancel before ours runs; nothing about the order either way.
            expect(headers === pk && ["request", "cancel"].includes(action) ? [401, 404] : [404]).toContain(
              res.status
            )
          }
        }
      })
    })
  },
})
