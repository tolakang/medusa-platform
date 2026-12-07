import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import { CUSTOMER_CANCELED_MESSAGE } from "../../src/api/vendors/me/orders/[id]/fulfillments/route"
import { SUSPENDED_VENDOR_ITEM_MESSAGE } from "../../src/lib/vendor-suspension"
import { VENDOR_HANDLE_TAKEN_MESSAGE } from "../../src/workflows/marketplace/create-vendor"
import { IP_SECRET, marketplaceTestKit } from "../helpers/marketplace"

jest.setTimeout(240 * 1000)

// F-192 (marketplace audit A: MA3 shipment, MA4, MA5, MA7, MA15; MB1): a
// suspended vendor's items can't start a payment, a vendor can't fulfil a
// cancelled customer order or an item twice, a fulfilment records the
// shipment, a vendor's product has the default shipping profile and only the
// allowed fields, a Khmer shop name can sign up, and a vendor's order view
// has no customer email.
medusaIntegrationTestRunner({
  env: { SHOPPER_IP_SECRET: IP_SECRET },
  testSuite: ({ api, getContainer }) => {
    describe("marketplace checkout and fulfilment guards (F-192)", () => {
      const kit = marketplaceTestKit(api, getContainer)
      let shop: Awaited<ReturnType<typeof kit.setupShop>>
      let admin: { headers: Record<string, string> }
      const call = (request: Promise<any>) =>
        request.then(
          (res) => res,
          (err) => err.response
        )

      beforeEach(async () => {
        shop = await kit.setupShop()
        admin = await kit.adminAuth()
      })

      const oneOrder = async (quantity = 1) => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        await kit.giveProducts(dara.id, ["t-shirt"])
        const cartId = await kit.readyCart(shop, [{ handle: "t-shirt", quantity }])
        const done = await api.post(`/store/carts/${cartId}/complete-vendor`, {}, shop.store)
        return {
          dara,
          cartId,
          parentId: done.data.order.id as string,
          childId: done.data.vendor_orders[0].order_id as string,
        }
      }

      it("a suspended vendor's items can't start a payment or a cart (MA5)", async () => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        await kit.giveProducts(dara.id, ["t-shirt"])
        const cartId = await kit.readyCart(shop, [{ handle: "t-shirt", quantity: 1 }])
        const {
          data: [cart],
        } = await kit.query().graph({
          entity: "cart",
          fields: ["payment_collection.id"],
          filters: { id: cartId },
        })
        const collectionId = cart.payment_collection!.id
        const sessions = () =>
          call(
            api.post(
              `/store/payment-collections/${collectionId}/payment-sessions`,
              { provider_id: "pp_system_default" },
              shop.store
            )
          )
        expect((await sessions()).status).toBe(200)

        await api.post(`/admin/vendors/${dara.id}`, { status: "suspended" }, admin)
        const refused = await sessions()
        expect(refused.status).toBe(400)
        expect(refused.data.message).toBe(SUSPENDED_VENDOR_ITEM_MESSAGE)
        const create = await call(
          api.post(
            "/store/carts",
            { region_id: shop.regionId, items: [{ variant_id: await kit.variantOf("t-shirt"), quantity: 1 }] },
            shop.store
          )
        )
        expect(create.status).toBe(400)

        await api.post(`/admin/vendors/${dara.id}`, { status: "active" }, admin)
        expect((await sessions()).status).toBe(200)
      })

      it("refuses to fulfil when the customer's order was cancelled, and adds a repeated item up (MA7)", async () => {
        const { dara, parentId, childId } = await oneOrder(2)
        const order = (await api.get(`/vendors/me/orders/${childId}`, dara.auth)).data.order
        const line = order.items[0].id as string
        expect(order.email).toBeUndefined()

        const twice = await call(
          api.post(
            `/vendors/me/orders/${childId}/fulfillments`,
            { items: [{ id: line, quantity: 2 }, { id: line, quantity: 2 }] },
            dara.auth
          )
        )
        expect(twice.status).toBe(400)
        expect(twice.data.message).toBe("Only 2 of that item are left to send.")

        // The parent was cancelled but this child could not be (set directly: no event runs).
        await getContainer().resolve(Modules.ORDER).updateOrders(parentId, { status: "canceled" })
        const refused = await call(api.post(`/vendors/me/orders/${childId}/fulfillments`, {}, dara.auth))
        expect(refused.status).toBe(400)
        expect(refused.data.message).toBe(CUSTOMER_CANCELED_MESSAGE)
        await getContainer().resolve(Modules.ORDER).updateOrders(parentId, { status: "pending" })

        // Two half entries make one fulfilment of two.
        const split = await call(
          api.post(
            `/vendors/me/orders/${childId}/fulfillments`,
            { items: [{ id: line, quantity: 1 }, { id: line, quantity: 1 }] },
            dara.auth
          )
        )
        expect(split.status).toBe(200)
        expect(split.data.order.fully_fulfilled).toBe(true)
        expect(split.data.order.fulfillments).toHaveLength(1)
      })

      it("a fulfilment records the shipment, so the customer sees Shipped (MA3)", async () => {
        const { dara, childId } = await oneOrder()
        const res = await call(
          api.post(`/vendors/me/orders/${childId}/fulfillments`, { tracking_number: "TRK1" }, dara.auth)
        )
        expect(res.status).toBe(200)
        const {
          data: [order],
        } = await kit.query().graph({
          entity: "order",
          fields: ["fulfillments.shipped_at"],
          filters: { id: childId },
        })
        expect(order.fulfillments![0]!.shipped_at).toBeTruthy()
        expect(res.data.order.fulfillments[0].labels[0].tracking_number).toBe("TRK1")
      })

      const product = (extra: Record<string, unknown> = {}) => ({
        title: "Mat",
        options: [{ title: "Size", values: ["One"] }],
        variants: [{ title: "One", options: { Size: "One" }, prices: [{ amount: 10, currency_code: "usd" }] }],
        ...extra,
      })

      it("a vendor's product has the default shipping profile and only the allowed fields (MA4)", async () => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        for (const extra of [
          { shipping_profile_id: "sp_other" },
          { is_giftcard: true },
          { metadata: { x: 1 } },
          { sales_channels: [{ id: "sc_1" }] },
          { collection_id: "pcol_1" },
          { thumbnail: "http://tracker.example/p.png" },
        ]) {
          const res = await call(api.post("/vendors/products", product(extra), dara.auth))
          expect({ extra, status: res.status }).toEqual({ extra, status: 400 })
        }
        const withVariantExtra = product({
          variants: [{ title: "One", options: { Size: "One" }, prices: [{ amount: 1, currency_code: "usd" }], allow_backorder: true, inventory_items: [] }],
        })
        expect((await call(api.post("/vendors/products", withVariantExtra, dara.auth))).status).toBe(400)

        const ok = await call(
          api.post("/vendors/products", product({ thumbnail: "https://cdn.example/m.png" }), dara.auth)
        )
        expect(ok.status).toBe(201)
        const {
          data: [stored],
        } = await kit.query().graph({
          entity: "product",
          fields: ["shipping_profile.type", "is_giftcard"],
          filters: { id: ok.data.product.id },
        })
        expect(stored.shipping_profile?.type).toBe("default")
        expect(stored.is_giftcard).toBe(false)
      })

      it("a shop name without Latin letters signs up, and a taken name gets a suffix (MB1)", async () => {
        const khmer = await kit.signUpVendor(admin, "khmer@vendor.test", "ហាងផ្កា")
        const first = await api.get("/admin/vendors/" + khmer.id, admin)
        expect(first.data.vendor.handle).toMatch(/^shop-[0-9a-f]{6}$/)
        const a = await kit.signUpVendor(admin, "a@vendor.test", "Dara Crafts")
        const b = await kit.signUpVendor(admin, "b@vendor.test", "Dara Crafts")
        expect((await api.get("/admin/vendors/" + a.id, admin)).data.vendor.handle).toBe("dara-crafts")
        expect((await api.get("/admin/vendors/" + b.id, admin)).data.vendor.handle).toBe("dara-crafts-2")

        // A handle the sign-up names itself is still refused when taken.
        const reg = await api.post(
          "/auth/vendor/emailpass/register",
          { email: "c@vendor.test", password: "vendor-pass-1" },
          { headers: kit.freshIp() }
        )
        const taken = await call(
          api.post("/vendors", { name: "Other", handle: "dara-crafts" }, kit.bearer(reg.data.token))
        )
        expect(taken.status).toBe(422)
        expect(taken.data.message).toBe(VENDOR_HANDLE_TAKEN_MESSAGE)
      })
    })
  },
})
