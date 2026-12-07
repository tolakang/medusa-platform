import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { capturePaymentWorkflow, createDefaultsWorkflow, createShippingProfilesWorkflow } from "@medusajs/medusa/core-flows"
import jwt from "jsonwebtoken"
import { BOOKING_LENGTH_MESSAGE } from "../../src/lib/booking-cart-rules"
import { BOOKING_MODULE } from "../../src/modules/booking"
import type BookingModuleService from "../../src/modules/booking/service"
import seed from "../../src/scripts/seed"
import seedBookingDemo from "../../src/scripts/seed-booking-demo"

jest.setTimeout(240 * 1000)

const monday = (() => {
  const d = new Date(Date.now() + 7 * 24 * 3600 * 1000)
  d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7))
  return d.toISOString().slice(0, 10)
})()

// F-167 / F-168 / F-175: a booking line is the length and the service it was
// priced for, and it stays the line the server made.
medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("booking cart integrity (F-167, F-168, F-175)", () => {
      let store: { headers: Record<string, string> }
      let admin: { headers: Record<string, string> }
      let regionId: string
      let haircut: string
      let hour: string
      let productId: string
      const query = () => getContainer().resolve(ContainerRegistrationKeys.QUERY)
      const service = () => getContainer().resolve<BookingModuleService>(BOOKING_MODULE)
      const call = (request: Promise<any>) =>
        request.then(
          (r) => r,
          (e) => e.response
        )
      const customer = async (email: string) => {
        const container = getContainer()
        const c = await container.resolve(Modules.CUSTOMER).createCustomers({ email, first_name: "Sok", last_name: "chan" })
        const identity = await container.resolve(Modules.AUTH).createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: email }],
          app_metadata: { customer_id: c.id },
        })
        const token = jwt.sign({ actor_id: c.id, actor_type: "customer", auth_identity_id: identity.id }, "supersecret", { expiresIn: "1d" })
        return { headers: { ...store.headers, authorization: `Bearer ${token}` } }
      }
      const slots = async () => (await api.get(`/store/booking/slots?variant_id=${haircut}&date=${monday}`, store)).data.slots
      // Notifications sent so far by template, waited for (subscribers run after the response).
      const sent = async (template: string, count: number) => {
        let rows: any[] = []
        for (let i = 0; i < 40 && rows.length < count; i++) {
          rows = (await query().graph({ entity: "notification", fields: ["to", "channel", "data"], filters: { template } })).data
          if (rows.length < count) await new Promise((r) => setTimeout(r, 250))
        }
        return rows
      }
      // Book and pay a slot; returns the confirmed booking id.
      const bookAndPay = async (who: { headers: Record<string, string> }, slot: any) => {
        const cart = (await api.post("/store/carts", { region_id: regionId }, who)).data.cart.id
        const { data } = await api.post(
          "/store/booking/cart",
          { cart_id: cart, variant_id: haircut, resource_id: slot.resource_id, starts_at: slot.starts_at, ends_at: slot.ends_at },
          who
        )
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cart }, who)
        await api.post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, { provider_id: "pp_system_default" }, who)
        await api.post(`/store/carts/${cart}/complete`, {}, who)
        for (let i = 0; i < 40; i++) {
          if ((await service().retrieveBooking(data.booking.id)).status === "confirmed") break
          await new Promise((r) => setTimeout(r, 250))
        }
        return data.booking.id as string
      }

      beforeEach(async () => {
        const container = getContainer()
        process.env.BOOKING_DEFAULT_TIMEZONE = "Asia/Phnom_Penh"
        await createShippingProfilesWorkflow(container).run({ input: { data: [{ name: "Default Shipping Profile", type: "default" }] } })
        await createDefaultsWorkflow(container).run()
        await seed({ container })
        await seedBookingDemo({ container })
        const {
          data: [key],
        } = await query().graph({ entity: "api_key", fields: ["token"], filters: { type: "publishable" } })
        store = { headers: { "x-publishable-api-key": key.token } }
        regionId = (await query().graph({ entity: "region", fields: ["id"] })).data[0].id
        const {
          data: [product],
        } = await query().graph({ entity: "product", fields: ["id", "variants.id", "variants.title"], filters: { handle: "haircut" } })
        haircut = product.variants!.find((v) => v!.title === "30 min")!.id
        hour = product.variants!.find((v) => v!.title === "60 min")!.id
        productId = product.id
        const email = "admin@booking.test"
        const user = await container.resolve(Modules.USER).createUsers({ email })
        await container.resolve(Modules.AUTH).createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: email }],
          app_metadata: { user_id: user.id },
        })
        await container.resolve(Modules.AUTH).updateProvider("emailpass", { entity_id: email, password: "supersecret1" })
        admin = { headers: { authorization: `Bearer ${(await api.post("/auth/user/emailpass", { email, password: "supersecret1" })).data.token}` } }
      })

      // Buy the 5-pack and wait for the pass.
      const buyPass = async (who: any) => {
        const {
          data: [p],
        } = await query().graph({ entity: "product", fields: ["variants.id"], filters: { handle: "haircut-5-pack" } })
        const cart = (await api.post("/store/carts", { region_id: regionId }, who)).data.cart.id
        await api.post(`/store/carts/${cart}/line-items`, { variant_id: p.variants![0]!.id, quantity: 1 }, who)
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cart }, who)
        await api.post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, { provider_id: "pp_system_default" }, who)
        const done = await api.post(`/store/carts/${cart}/complete`, {}, who)
        expect([done.data.type, done.data.order.total]).toEqual(["order", 32])
        // A pass pays for bookings once its order is paid (F-171).
        const {
          data: [o],
        } = await query().graph({ entity: "order", fields: ["payment_collections.payments.id"], filters: { id: done.data.order.id } })
        await capturePaymentWorkflow(getContainer()).run({ input: { payment_id: o.payment_collections![0]!.payments![0]!.id } })
        let passes: any[] = []
        for (let i = 0; i < 40 && !passes.length; i++) {
          passes = (await api.get("/store/booking/passes", who)).data.passes
          if (!passes.length) await new Promise((r) => setTimeout(r, 250))
        }
        return passes[0]
      }
      const bookWithPass = async (who: any, passId: string, slot: any) => {
        const cart = (await api.post("/store/carts", { region_id: regionId }, who)).data.cart.id
        const added = await call(
          api.post(
            "/store/booking/cart",
            { cart_id: cart, variant_id: haircut, resource_id: slot.resource_id, starts_at: slot.starts_at, ends_at: slot.ends_at, pass_id: passId },
            who
          )
        )
        return { cart, added }
      }
      const checkout = async (who: any, cart: string) => {
        const {
          data: { payment_collection },
        } = await api.post("/store/payment-collections", { cart_id: cart }, who)
        await api.post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, { provider_id: "pp_system_default" }, who)
        return call(api.post(`/store/carts/${cart}/complete`, {}, who))
      }
      const creditsLeft = async (who: any, want: number) => {
        let left = -1
        for (let i = 0; i < 40 && left !== want; i++) {
          left = (await api.get("/store/booking/passes", who)).data.passes[0].credits_left
          if (left !== want) await new Promise((r) => setTimeout(r, 250))
        }
        return left
      }

      it("refuses a hold longer than the variant's length", async () => {
        const sok = await customer("sok@example.com")
        const [slot] = await slots()
        const cart = (await api.post("/store/carts", { region_id: regionId }, sok)).data.cart.id
        const start = new Date(slot.starts_at)
        const eightHours = new Date(start.getTime() + 8 * 3600_000).toISOString()
        const refused = await call(
          api.post("/store/booking/cart", { cart_id: cart, variant_id: haircut, resource_id: slot.resource_id, starts_at: slot.starts_at, ends_at: eightHours }, sok)
        )
        expect(refused.status).toBeGreaterThanOrEqual(400)
        expect(JSON.stringify(refused.data)).toContain(BOOKING_LENGTH_MESSAGE)
        expect((await service().listBookings({ cart_id: cart })).length).toBe(0)
        // The length the variant says still books.
        const ok = await call(
          api.post("/store/booking/cart", { cart_id: cart, variant_id: haircut, resource_id: slot.resource_id, starts_at: slot.starts_at, ends_at: slot.ends_at }, sok)
        )
        expect(ok.status).toBe(200)
      })

      it("refuses a line of another variant that carries the hold's metadata", async () => {
        const sok = await customer("sok@example.com")
        const [slot] = await slots()
        const cart = (await api.post("/store/carts", { region_id: regionId }, sok)).data.cart.id
        const added = await api.post(
          "/store/booking/cart",
          { cart_id: cart, variant_id: haircut, resource_id: slot.resource_id, starts_at: slot.starts_at, ends_at: slot.ends_at },
          sok
        )
        const line = (await api.get(`/store/carts/${cart}`, sok)).data.cart.items[0]
        // A copy of the line for the 60-minute variant, or the same variant
        // again, is not the line the hold was made for.
        const copy = (variant_id: string) =>
          call(api.post(`/store/carts/${cart}/line-items`, { variant_id, quantity: 1, metadata: line.metadata }, sok))
        // Removing the real line first, so the copy isn't just a second line
        // with the same booking.
        await api.delete(`/store/carts/${cart}/line-items/${line.id}`, sok)
        expect((await copy(hour)).status).toBeGreaterThanOrEqual(400)
        expect((await copy(haircut)).status).toBeGreaterThanOrEqual(400)
        expect((await api.get(`/store/carts/${cart}`, sok)).data.cart.items).toEqual([])
        expect(added.data.booking.id).toBeTruthy()
      })

      it("keeps the pass key on a pass line (a metadata update can't drop it)", async () => {
        const sok = await customer("sok@example.com")
        const pass = await buyPass(sok)
        const [slot] = await slots()
        const { cart, added } = await bookWithPass(sok, pass.id, slot)
        expect(added.status).toBe(200)
        const line = (await api.get(`/store/carts/${cart}`, sok)).data.cart.items[0]
        expect(line.metadata.booking_pass_id).toBe(pass.id)
        const { booking_pass_id: _dropped, ...without } = line.metadata
        const refused = await call(api.post(`/store/carts/${cart}/line-items/${line.id}`, { quantity: line.quantity, metadata: without }, sok))
        expect(refused.status).toBeGreaterThanOrEqual(400)
        const after = (await api.get(`/store/carts/${cart}`, sok)).data.cart.items[0]
        expect([after.unit_price, after.metadata.booking_pass_id]).toEqual([0, pass.id])
      })
    })
  },
})
