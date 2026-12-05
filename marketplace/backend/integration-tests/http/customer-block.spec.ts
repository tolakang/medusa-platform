import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import jwt from "jsonwebtoken"

// Blocked customers (TASKS P1-24): an admin blocks a customer; the customer
// can't sign in, use their token, create another account with the email or
// check out (also as a guest with the email); unblocking restores access.
jest.setTimeout(120 * 1000)

const PASSWORD = "Local-Test-Pass-1"

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("Customer blocking (TASKS P1-24)", () => {
      const call = (method: "get" | "post" | "delete", path: string, headers: object, body?: object) =>
        (method === "post" ? api.post(path, body ?? {}, { headers }) : api[method](path, { headers }))
          .then((r) => ({ status: r.status, data: r.data }))
          .catch((e) => ({ status: e.response.status, data: e.response.data }))

      async function setup() {
        const container = getContainer()
        const key = await container.resolve(Modules.API_KEY).createApiKeys({
          title: "Store",
          type: "publishable",
          created_by: "test",
        })
        const pk = { "x-publishable-api-key": key.token }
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
        const email = "Blocked@Example.com"
        const customer = await container.resolve(Modules.CUSTOMER).createCustomers({ email, has_account: true })
        const identity = await auth.createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: email }],
          app_metadata: { customer_id: customer.id },
        })
        await auth.updateProvider("emailpass", { entity_id: email, password: PASSWORD })
        const shopper = {
          ...pk,
          authorization: `Bearer ${jwt.sign(
            { actor_id: customer.id, actor_type: "customer", auth_identity_id: identity.id },
            "supersecret",
            { expiresIn: "1d" }
          )}`,
        }
        return { container, pk, admin, email, customer, shopper }
      }

      it("blocks and unblocks a customer everywhere", async () => {
        const { container, pk, admin, email, customer, shopper } = await setup()
        const path = `/admin/customers/${customer.id}/block`

        expect((await call("get", "/store/customers/me", shopper)).status).toEqual(200)
        expect((await call("get", path, admin)).data.block).toBeNull()

        const blocked = await call("post", path, admin, { reason: "Chargeback fraud" })
        expect(blocked.status).toEqual(200)
        expect(blocked.data.block).toMatchObject({ email: "blocked@example.com", reason: "Chargeback fraud", blocked_until: null })
        expect((await call("get", "/admin/customer-blocks", admin)).data.customer_blocks).toHaveLength(1)

        // Existing token, sign-in, a second account, and checkout are refused.
        const me = await call("get", "/store/customers/me", shopper)
        expect(me.status).toEqual(403)
        expect(me.data.message).toMatch(/blocked/)
        const signIn = await call("post", "/auth/customer/emailpass", {}, { email, password: PASSWORD })
        expect(signIn.status).toEqual(403)
        // A new sign-up with the same email (lowercase is a new identity) can't
        // create a second customer.
        const reg = await call("post", "/auth/customer/emailpass/register", {}, { email: "blocked@example.com", password: PASSWORD })
        const second = await call("post", "/store/customers", { ...pk, authorization: `Bearer ${reg.data.token}` }, { email: "blocked@example.com" })
        expect(second.status).toEqual(403)

        const [guestCart] = await container
          .resolve(Modules.CART)
          .createCarts([{ currency_code: "usd", email: "BLOCKED@example.com" }])
        const checkout = await call("post", `/store/carts/${guestCart.id}/complete`, pk)
        expect(checkout.status).toEqual(403)
        // The marketplace storefront places orders on /complete-vendor: the same refusal (F-122).
        const vendorCheckout = await call("post", `/store/carts/${guestCart.id}/complete-vendor`, pk)
        expect(vendorCheckout.status).toEqual(403)
        expect(vendorCheckout.data.message).toMatch(/blocked/)

        // Other customers are not affected.
        const other = await call("post", "/auth/customer/emailpass", {}, { email: "nobody@example.com", password: PASSWORD })
        expect(other.status).toEqual(401)

        const unblocked = await call("delete", path, admin)
        expect(unblocked.data).toEqual({ unblocked: true })
        expect((await call("get", "/store/customers/me", shopper)).status).toEqual(200)
        expect((await call("post", "/auth/customer/emailpass", {}, { email, password: PASSWORD })).status).toEqual(200)
        expect((await call("get", "/admin/customer-blocks", admin)).data.customer_blocks).toHaveLength(0)
      })

      it("ends a block on its end date, and refuses a past date", async () => {
        const { container, admin, customer, shopper } = await setup()
        const path = `/admin/customers/${customer.id}/block`
        const past = await call("post", path, admin, { blocked_until: new Date(Date.now() - 60_000).toISOString() })
        expect(past.status).toEqual(400)

        await call("post", path, admin, { blocked_until: new Date(Date.now() + 86_400_000).toISOString() })
        expect((await call("get", "/store/customers/me", shopper)).status).toEqual(403)

        // Move the end date into the past, as if a day had gone by.
        const service = container.resolve("customer_block") as {
          listCustomerBlocks: (f: object) => Promise<{ id: string }[]>
          updateCustomerBlocks: (d: object) => Promise<unknown>
        }
        const [row] = await service.listCustomerBlocks({ customer_id: customer.id })
        await service.updateCustomerBlocks({ id: row.id, blocked_until: new Date(Date.now() - 1000) })
        expect((await call("get", "/store/customers/me", shopper)).status).toEqual(200)
      })

      it("only lets admins block, and refuses unknown fields", async () => {
        const { admin, customer, shopper } = await setup()
        const path = `/admin/customers/${customer.id}/block`
        expect((await call("post", path, shopper, {})).status).toEqual(401)
        expect((await call("post", path, admin, { admin: true })).status).toEqual(400)
        expect((await call("post", "/admin/customers/cus_missing/block", admin, {})).status).toEqual(404)
      })

      it("refuses starting a payment for a blocked buyer (F-135)", async () => {
        // A provider callback (PayWay) completes the cart inside Medusa without
        // /store/carts/:id/complete, so the block must stop the payment itself.
        const { container, pk, admin, customer, shopper } = await setup()
        await call("post", `/admin/customers/${customer.id}/block`, admin, {})
        const carts = container.resolve(Modules.CART)
        const payments = container.resolve(Modules.PAYMENT)
        const link = container.resolve(ContainerRegistrationKeys.LINK)
        const collectionFor = async (email: string) => {
          const [cart] = await carts.createCarts([{ currency_code: "usd", email }])
          const collection = await payments.createPaymentCollections({ currency_code: "usd", amount: 10 })
          await link.create({
            [Modules.CART]: { cart_id: cart.id },
            [Modules.PAYMENT]: { payment_collection_id: collection.id },
          })
          return collection.id
        }
        const start = (id: string, headers: object) =>
          call("post", `/store/payment-collections/${id}/payment-sessions`, headers, {
            provider_id: "pp_system_default",
          })

        const guest = await start(await collectionFor("BLOCKED@example.com"), pk)
        expect(guest.status).toEqual(403)
        expect(guest.data.message).toMatch(/blocked/)
        // The blocked customer's own token, whatever email the cart carries.
        const other = await collectionFor("nobody@example.com")
        expect((await start(other, shopper)).status).toEqual(403)
        // Another buyer is not affected: refused later for other reasons, never as blocked.
        const free = await start(other, pk)
        expect(free.data?.message ?? "").not.toMatch(/blocked/)
      })
    })
  },
})
