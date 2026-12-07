import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { cancelOrderWorkflow } from "@medusajs/medusa/core-flows"
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace"
import type MarketplaceModuleService from "../../src/modules/marketplace/service"
import vendorOrdersOrderPlaced from "../../src/subscribers/vendor-orders-order-placed"
import vendorOrdersOrderCanceled from "../../src/subscribers/vendor-orders-order-canceled"
import vendorCommissionOrderCanceled from "../../src/subscribers/vendor-commission-order-canceled"
import { flagRefundedParent } from "../../src/workflows/marketplace/refund-review"
import { NO_PAYOUT_MESSAGE, runVendorPayouts } from "../../src/jobs/vendor-payouts"
import { IP_SECRET, marketplaceTestKit } from "../helpers/marketplace"

jest.setTimeout(240 * 1000)

// F-190 (marketplace audit A, MA1, MA9, MA10, MA13): the subscribers that a
// retried event runs again change nothing the second time, the payout job
// catches up two days and then alerts, the vendor lists are paged, and an
// admin can't send a vendor back to "pending".
medusaIntegrationTestRunner({
  env: { SHOPPER_IP_SECRET: IP_SECRET, MARKETPLACE_DEFAULT_COMMISSION_RATE: "10" },
  testSuite: ({ api, getContainer }) => {
    describe("marketplace reliability (F-190)", () => {
      const kit = marketplaceTestKit(api, getContainer)
      const marketplace = () => getContainer().resolve<MarketplaceModuleService>(MARKETPLACE_MODULE)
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

      const twoVendorOrder = async () => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        const sok = await kit.signUpVendor(admin, "sok@vendor.test", "Sok Goods")
        await kit.giveProducts(dara.id, ["t-shirt"])
        await kit.giveProducts(sok.id, ["sweatshirt"])
        const cartId = await kit.readyCart(shop, [
          { handle: "t-shirt", quantity: 1 },
          { handle: "sweatshirt", quantity: 1 },
        ])
        const res = await api.post(`/store/carts/${cartId}/complete-vendor`, {}, shop.store)
        const childIds = (res.data.vendor_orders as { order_id: string }[]).map((c) => c.order_id)
        return { dara, sok, parentId: res.data.order.id as string, childIds }
      }

      it("a retried order.placed makes no second set of child orders or commissions", async () => {
        const { parentId } = await twoVendorOrder()
        const container = getContainer()
        for (let i = 0; i < 2; i++) {
          await vendorOrdersOrderPlaced({ event: { name: "order.placed", data: { id: parentId } }, container } as any)
        }
        const { data: [parent] } = await kit.query().graph({
          entity: "order",
          fields: ["metadata"],
          filters: { id: parentId },
        })
        expect((parent.metadata?.child_order_ids as string[]).length).toBe(2)
        expect(await marketplace().listVendorCommissions({})).toHaveLength(2)
      })

      it("a retried cancel cascade and refund flag change nothing the second time", async () => {
        const { parentId, childIds } = await twoVendorOrder()
        const container = getContainer()
        await cancelOrderWorkflow(container).run({ input: { order_id: parentId } })
        // The event bus runs the cascade once by itself; wait for it, then run
        // the subscribers again as a retry would.
        for (let i = 0; i < 80; i++) {
          const { data } = await kit.query().graph({ entity: "order", fields: ["status"], filters: { id: childIds } })
          if (data.every((o) => o.status === "canceled")) break
          await new Promise((r) => setTimeout(r, 250))
        }
        for (let i = 0; i < 2; i++) {
          await vendorOrdersOrderCanceled({ event: { name: "order.canceled", data: { id: parentId } }, container } as any)
          for (const id of childIds) {
            await vendorCommissionOrderCanceled({ event: { name: "order.canceled", data: { id } }, container } as any)
          }
        }
        const commissions = await marketplace().listVendorCommissions({})
        expect(commissions.map((c) => c.status)).toEqual(["cancelled", "cancelled"])
      })

      it("the refund flag marks pending commissions once and again leaves them as they are", async () => {
        const { parentId } = await twoVendorOrder()
        const container = getContainer()
        expect((await flagRefundedParent(container, parentId)).flagged).toBe(2)
        expect((await flagRefundedParent(container, parentId)).flagged).toBe(2)
        const commissions = await marketplace().listVendorCommissions({})
        expect(commissions.map((c) => c.refund_review)).toEqual(["to_review", "to_review"])
      })

      const nextMonthDay = (day: number) => {
        const now = new Date()
        return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, day, 2))
      }

      it("the payout job runs on day 1 and the two days after, and alerts on day 4 when nothing was paid", async () => {
        await twoVendorOrder() // not fulfilled and not paid: nothing is payable
        const container = getContainer()
        expect(await runVendorPayouts(container, nextMonthDay(2))).toBe("run")
        expect(await marketplace().listVendorPayouts({})).toHaveLength(0)
        await expect(runVendorPayouts(container, nextMonthDay(4))).rejects.toThrow(
          NO_PAYOUT_MESSAGE(new Date().toISOString().slice(0, 7), 2)
        )
        expect(await runVendorPayouts(container, nextMonthDay(10))).toBe("none")
      })

      it("a payout missed on day 1 is made on day 3, once, and day 4 stays quiet", async () => {
        const { dara, sok, parentId, childIds } = await twoVendorOrder()
        const owner = [dara, sok]
        // Fulfil both child orders and capture the payment.
        for (const [i, id] of childIds.entries()) {
          const vendorOfChild = (await marketplace().listVendorCommissions({ order_id: id }))[0].vendor_id
          const v = owner.find((o) => o.id === vendorOfChild)!
          expect((await api.post(`/vendors/me/orders/${id}/fulfillments`, {}, v.auth)).status).toBe(200)
          expect(i).toBeLessThan(2)
        }
        const { data: [parent] } = await kit.query().graph({
          entity: "order",
          fields: ["payment_collections.payments.id"],
          filters: { id: parentId },
        })
        await api.post(`/admin/payments/${parent.payment_collections![0]!.payments![0]!.id}/capture`, {}, admin)
        const container = getContainer()
        expect(await runVendorPayouts(container, nextMonthDay(3))).toBe("run")
        expect(await marketplace().listVendorPayouts({})).toHaveLength(2)
        expect(await runVendorPayouts(container, nextMonthDay(3))).toBe("run")
        expect(await marketplace().listVendorPayouts({})).toHaveLength(2)
        expect(await runVendorPayouts(container, nextMonthDay(4))).toBe("check")
      })

      it("pages the vendor's orders and products, with totals", async () => {
        const { dara } = await twoVendorOrder()
        const all = await call(api.get("/vendors/me/orders", dara.auth))
        expect(all.status).toBe(200)
        expect(all.data).toEqual(
          expect.objectContaining({ count: 1, total: 1, open_count: 1, limit: 50, offset: 0 })
        )
        const none = await call(api.get("/vendors/me/orders?limit=1&offset=1", dara.auth))
        expect(none.data.orders).toHaveLength(0)
        expect(none.data.count).toBe(1)
        const open = await call(api.get("/vendors/me/orders?open=true", dara.auth))
        expect(open.data.orders).toHaveLength(1)
        expect((await call(api.get("/vendors/me/orders?limit=1000", dara.auth))).status).toBe(400)
        expect((await call(api.get("/vendors/me/orders?bogus=1", dara.auth))).status).toBe(400)
        // Fulfilled: no longer open, still listed.
        const id = all.data.orders[0].id
        await api.post(`/vendors/me/orders/${id}/fulfillments`, {}, dara.auth)
        const after = await call(api.get("/vendors/me/orders?open=true", dara.auth))
        expect(after.data.orders).toHaveLength(0)
        expect(after.data.open_count).toBe(0)
        expect(after.data.total).toBe(1)

        const products = await call(api.get("/vendors/products?limit=1", dara.auth))
        expect(products.status).toBe(200)
        expect(products.data).toEqual(expect.objectContaining({ count: 1, limit: 1, offset: 0 }))
        expect(products.data.products).toHaveLength(1)
        const one = await call(api.get(`/vendors/products?id=${products.data.products[0].id}`, dara.auth))
        expect(one.data.products).toHaveLength(1)
        const other = await call(api.get("/vendors/products?id=prod_notmine", dara.auth))
        expect(other.data.products).toHaveLength(0)
      })

      it("an admin can approve or suspend a vendor but not send it back to pending (MA13)", async () => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        const res = await call(api.post(`/admin/vendors/${dara.id}`, { status: "pending" }, admin))
        expect(res.status).toBe(400)
        expect((await call(api.post(`/admin/vendors/${dara.id}`, { status: "suspended" }, admin))).status).toBe(200)
        expect((await call(api.post(`/admin/vendors/${dara.id}`, { status: "active" }, admin))).status).toBe(200)
      })
    })
  },
})
