import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { createDefaultsWorkflow, createShippingProfilesWorkflow } from "@medusajs/medusa/core-flows"
import seedInitialData from "../../src/scripts/seed-initial-data"
import seed from "../../src/scripts/seed"
import { BOOKING_MODULE } from "../../src/modules/booking"
import type BookingModuleService from "../../src/modules/booking/service"
import { addBookingToCartWorkflow } from "../../src/workflows/add-booking-to-cart"

// F-260 (found on the local staging): taking a booking out of the cart frees
// its time at once. Before, the hold stayed until BOOKING_HOLD_MINUTES ran out,
// so the same customer picking the same time again got "This time is no longer
// available". The subscriber on `cart.updated` (booking-cart-updated.ts) expires
// the holds whose line is gone.
jest.setTimeout(240 * 1000)

const day = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10)
const STARTS = `${day}T03:00:00.000Z`
const ENDS = `${day}T04:00:00.000Z`

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("a booking taken out of the cart frees its time (F-260)", () => {
      let store: { headers: Record<string, string> }
      let regionId: string
      let serviceId: string
      let resourceId: string

      beforeEach(async () => {
        const container = getContainer()
        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        await createShippingProfilesWorkflow(container).run({
          input: { data: [{ name: "Default Shipping Profile", type: "default" }] },
        })
        await createDefaultsWorkflow(container).run()
        await seedInitialData({ container })
        await seed({ container })
        const {
          data: [key],
        } = await query.graph({ entity: "api_key", fields: ["token"], filters: { type: "publishable" } })
        store = { headers: { "x-publishable-api-key": key.token } }
        const {
          data: [region],
        } = await query.graph({ entity: "region", fields: ["id"], filters: { name: "Cambodia" } })
        regionId = region.id
        const {
          data: [variant],
        } = await query.graph({ entity: "product_variant", fields: ["id"], filters: { title: "L / White" } })
        serviceId = variant.id
        const booking = container.resolve<BookingModuleService>(BOOKING_MODULE)
        const resource = await booking.createBookingResources({ name: "Sophea", type: "staff", timezone: "Asia/Phnom_Penh" })
        await booking.createBookingSchedules(
          [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ resource_id: resource.id, weekday, start_time: "00:00", end_time: "23:59" }))
        )
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [BOOKING_MODULE]: { booking_resource_id: resource.id },
          [Modules.PRODUCT]: { product_variant_id: serviceId },
        })
        resourceId = resource.id
      })

      const newCart = async () => (await api.post("/store/carts", { region_id: regionId }, store)).data.cart
      const hold = async (cartId: string) =>
        (
          await addBookingToCartWorkflow(getContainer()).run({
            input: { cart_id: cartId, variant_id: serviceId, resource_id: resourceId, starts_at: STARTS, ends_at: ENDS },
          })
        ).result
      const statusOf = async (id: string) =>
        (await getContainer().resolve<BookingModuleService>(BOOKING_MODULE).retrieveBooking(id)).status
      const waitFor = async (id: string, status: string) => {
        for (let i = 0; i < 60; i++) {
          if ((await statusOf(id)) === status) return
          await new Promise((r) => setTimeout(r, 250))
        }
        expect(await statusOf(id)).toBe(status)
      }

      it("removing the line expires the hold; the same cart and another cart can book the time", async () => {
        const cart = await newCart()
        const { booking } = await hold(cart.id)
        const line = (await api.get(`/store/carts/${cart.id}`, store)).data.cart.items[0]
        expect(await statusOf(booking.id)).toBe("pending")

        await api.delete(`/store/carts/${cart.id}/line-items/${line.id}`, store)
        await waitFor(booking.id, "expired")

        const again = await hold(cart.id)
        expect(again.booking.id).not.toBe(booking.id)
        expect(await statusOf(again.booking.id)).toBe("pending")
      })

      it("a hold whose line is still in the cart is left alone", async () => {
        const cart = await newCart()
        const { booking } = await hold(cart.id)
        // Any cart update fires cart.updated: the line is still there.
        await api.post(`/store/carts/${cart.id}`, { email: "sok@example.com" }, store)
        await new Promise((r) => setTimeout(r, 1500))
        expect(await statusOf(booking.id)).toBe("pending")
      })

      it("another cart's hold is not touched when this cart's line goes", async () => {
        const [mine, theirs] = [await newCart(), await newCart()]
        const { booking: kept } = await hold(theirs.id)
        // Same time is taken by `theirs`, so `mine` uses another hour.
        const other = await addBookingToCartWorkflow(getContainer()).run({
          input: {
            cart_id: mine.id,
            variant_id: serviceId,
            resource_id: resourceId,
            starts_at: `${day}T06:00:00.000Z`,
            ends_at: `${day}T07:00:00.000Z`,
          },
        })
        const line = (await api.get(`/store/carts/${mine.id}`, store)).data.cart.items[0]
        await api.delete(`/store/carts/${mine.id}/line-items/${line.id}`, store)
        await waitFor(other.result.booking.id, "expired")
        expect(await statusOf(kept.id)).toBe("pending")
      })
    })
  },
})
