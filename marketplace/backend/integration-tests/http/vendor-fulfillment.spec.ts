import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import { NOTHING_TO_FULFIL_MESSAGE } from "../../src/api/vendors/me/orders/[id]/fulfillments/route"
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace"
import type MarketplaceModuleService from "../../src/modules/marketplace/service"
import { IP_SECRET, marketplaceTestKit } from "../helpers/marketplace"

jest.setTimeout(240 * 1000)

// TASKS P6-10 (plan §9.6 acceptance): a cart with items from two vendors
// produces two child orders that each vendor sees and fulfils separately,
// and only its own. Also the vendor portal's order routes (P6-09).
medusaIntegrationTestRunner({
  env: { SHOPPER_IP_SECRET: IP_SECRET },
  testSuite: ({ api, getContainer }) => {
    describe("vendor orders and fulfilment (TASKS P6-09, P6-10)", () => {
      const kit = marketplaceTestKit(api, getContainer)
      let shop: Awaited<ReturnType<typeof kit.setupShop>>
      let admin: { headers: Record<string, string> }

      beforeEach(async () => {
        shop = await kit.setupShop()
        admin = await kit.adminAuth()
      })

      const call = (request: Promise<any>) =>
        request.then(
          (res) => res,
          (err) => err.response
        )

      const stockOf = async (handle: string) => {
        const variantId = await kit.variantOf(handle)
        const {
          data: [variant],
        } = await kit.query().graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: variantId },
        })
        const inventory = getContainer().resolve(Modules.INVENTORY)
        const levels = await inventory.listInventoryLevels({
          inventory_item_id: variant.inventory_items![0]!.inventory_item_id,
        })
        return {
          stocked: levels.reduce((s, l) => s + Number(l.stocked_quantity), 0),
          reserved: levels.reduce((s, l) => s + Number(l.reserved_quantity), 0),
        }
      }

      it("each vendor sees and fulfils only its own order (P6-10)", async () => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        const sok = await kit.signUpVendor(admin, "sok@vendor.test", "Sok Goods")
        await kit.giveProducts(dara.id, ["t-shirt"])
        await kit.giveProducts(sok.id, ["sweatshirt"])
        const before = await stockOf("t-shirt")
        const cartId = await kit.readyCart(shop, [
          { handle: "t-shirt", quantity: 2 },
          { handle: "sweatshirt", quantity: 1 },
        ])
        const placed = await api.post(`/store/carts/${cartId}/complete-vendor`, {}, shop.store)
        const parentId = placed.data.order.id
        const childOf = (vendorId: string) =>
          (placed.data.vendor_orders as { vendor_id: string; order_id: string }[]).find(
            (c) => c.vendor_id === vendorId
          )!.order_id

        // Each vendor lists one order: its own.
        const daraOrders = await call(api.get("/vendors/me/orders", dara.auth))
        expect(daraOrders.status).toBe(200)
        expect(daraOrders.data.orders.map((o: { id: string }) => o.id)).toEqual([childOf(dara.id)])
        const sokOrders = await call(api.get("/vendors/me/orders", sok.auth))
        expect(sokOrders.data.orders.map((o: { id: string }) => o.id)).toEqual([childOf(sok.id)])

        const mine = daraOrders.data.orders[0]
        expect(mine.items).toHaveLength(1)
        expect(Number(mine.items[0].quantity)).toBe(2)
        expect(mine.shipping_address.city).toBe("Khan Chamkar Mon")
        expect(mine.fully_fulfilled).toBe(false)
        expect(mine.commission).toEqual(expect.objectContaining({ rate: 10, status: "pending" }))

        // Someone else's order, or the customer's parent order: 404.
        for (const id of [childOf(sok.id), parentId]) {
          expect((await call(api.get(`/vendors/me/orders/${id}`, dara.auth))).status).toBe(404)
          expect(
            (await call(api.post(`/vendors/me/orders/${id}/fulfillments`, {}, dara.auth))).status
          ).toBe(404)
        }

        // Dara fulfils its order: stock taken from the reservation.
        // Too many of an item is refused; one item with a tracking number is fine
        // (gap review 2026-11-24).
        const lineId = mine.items[0].id
        expect(
          (await call(api.post(`/vendors/me/orders/${childOf(dara.id)}/fulfillments`, { items: [{ id: lineId, quantity: 3 }] }, dara.auth))).status
        ).toBe(400)
        const part = await call(
          api.post(
            `/vendors/me/orders/${childOf(dara.id)}/fulfillments`,
            { items: [{ id: lineId, quantity: 1 }], tracking_number: "KH123", tracking_url: "https://track.example/KH123" },
            dara.auth
          )
        )
        expect(part.status).toBe(200)
        // A tracking link must be a web link (F-124).
        const bad = await call(
          api.post(
            `/vendors/me/orders/${childOf(dara.id)}/fulfillments`,
            { items: [{ id: lineId, quantity: 1 }], tracking_url: "javascript:alert(1)" },
            dara.auth
          )
        )
        expect(bad.status).toBe(400)
        expect(part.data.order.fully_fulfilled).toBe(false)
        const fulfilled = await call(
          api.post(`/vendors/me/orders/${childOf(dara.id)}/fulfillments`, {}, dara.auth)
        )
        expect(fulfilled.status).toBe(200)
        expect(fulfilled.data.order.fully_fulfilled).toBe(true)
        expect(fulfilled.data.order.fulfillments).toHaveLength(2)
        const after = await stockOf("t-shirt")
        expect(after.stocked).toBe(before.stocked - 2)
        expect(after.reserved).toBe(before.reserved)

        // Again: nothing left.
        const again = await call(
          api.post(`/vendors/me/orders/${childOf(dara.id)}/fulfillments`, {}, dara.auth)
        )
        expect(again.status).toBe(400)
        expect(again.data.message).toBe(NOTHING_TO_FULFIL_MESSAGE)

        // Sok's order is untouched until Sok fulfils it.
        const sokOrder = await call(api.get(`/vendors/me/orders/${childOf(sok.id)}`, sok.auth))
        expect(sokOrder.data.order.fully_fulfilled).toBe(false)
        const sokDone = await call(
          api.post(`/vendors/me/orders/${childOf(sok.id)}/fulfillments`, {}, sok.auth)
        )
        expect(sokDone.data.order.fully_fulfilled).toBe(true)
      })

      it("a vendor renames its shop and sets a logo; the handle stays", async () => {
        const dara = await kit.signUpVendor(admin, "rename@vendor.test", "Dara Crafts")
        const res = await call(api.post("/vendors/me", { name: "Dara Silk", logo: "https://cdn.example/l.png" }, dara.auth))
        expect(res.status).toBe(200)
        expect(res.data.vendor).toEqual(expect.objectContaining({ name: "Dara Silk", logo: "https://cdn.example/l.png" }))
        expect((await call(api.post("/vendors/me", { handle: "x" }, dara.auth))).status).toBe(400)
        expect((await call(api.post("/vendors/me", { logo: "not a url" }, dara.auth))).status).toBe(400)
        // Only web links (F-124): javascript: and data: URLs parse as URLs too.
        expect((await call(api.post("/vendors/me", { logo: "javascript:alert(1)" }, dara.auth))).status).toBe(400)
        expect((await call(api.post("/vendors/me", { logo: "data:text/html,x" }, dara.auth))).status).toBe(400)
        // Contact and payout details (vendor settings, 2026-11-25).
        const details = await call(
          api.post(
            "/vendors/me",
            {
              phone: "012 345 678",
              telegram: "darasilk",
              payout_account: "ABA 000 123 456",
              description: "Silk",
              current_password: "vendor-pass-1",
            },
            dara.auth
          )
        )
        expect(details.data.vendor).toEqual(
          expect.objectContaining({ phone: "012 345 678", telegram: "darasilk", payout_account: "ABA 000 123 456" })
        )
        expect((await call(api.post("/vendors/me", { phone: "call me" }, dara.auth))).status).toBe(400)
      })

      it("refuses other callers", async () => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        expect((await call(api.get("/vendors/me/orders", admin))).status).toBe(401)
        expect((await call(api.get("/vendors/me/orders"))).status).toBe(401)
        await getContainer()
          .resolve<MarketplaceModuleService>(MARKETPLACE_MODULE)
          .updateVendors({ id: dara.id, status: "pending" })
        expect((await call(api.get("/vendors/me/orders", dara.auth))).status).toBe(403)
      })
    })
  },
})
