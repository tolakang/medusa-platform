import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import { MARKETPLACE_MODULE } from "../../src/modules/marketplace"
import type MarketplaceModuleService from "../../src/modules/marketplace/service"
import { createVendorPayoutsWorkflow } from "../../src/workflows/marketplace/create-payouts"
import { PAYOUT_PASSWORD_MESSAGE, WRONG_PASSWORD_MESSAGE } from "../../src/lib/vendor-payout-account"
import { IP_SECRET, marketplaceTestKit } from "../helpers/marketplace"

jest.setTimeout(240 * 1000)

// F-191 (marketplace audit A MA2, B MB2/MB2b): the admin sees where a vendor
// is paid, the payout keeps the account it was made for, and changing the
// account needs the vendor's current password, checked by the backend.
medusaIntegrationTestRunner({
  env: { SHOPPER_IP_SECRET: IP_SECRET, MARKETPLACE_DEFAULT_COMMISSION_RATE: "10" },
  testSuite: ({ api, getContainer }) => {
    describe("vendor payout account (F-191)", () => {
      const kit = marketplaceTestKit(api, getContainer)
      const marketplace = () => getContainer().resolve<MarketplaceModuleService>(MARKETPLACE_MODULE)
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

      it("a change needs the current password; the same value and other fields don't", async () => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        const none = await call(api.post("/vendors/me", { payout_account: "ABA 111 222 333" }, dara.auth))
        expect(none.status).toBe(400)
        expect(none.data.message).toBe(PAYOUT_PASSWORD_MESSAGE)
        const wrong = await call(
          api.post("/vendors/me", { payout_account: "ABA 111 222 333", current_password: "not-the-one-1" }, dara.auth)
        )
        expect(wrong.status).toBe(400)
        expect(wrong.data.message).toBe(WRONG_PASSWORD_MESSAGE)
        expect((await marketplace().retrieveVendor(dara.id)).payout_account).toBeNull()

        const ok = await call(
          api.post("/vendors/me", { payout_account: "ABA 111 222 333", current_password: "vendor-pass-1" }, dara.auth)
        )
        expect(ok.status).toBe(200)
        expect(ok.data.vendor.payout_account).toBe("ABA 111 222 333")
        // Unchanged account, or other fields only: no password.
        expect(
          (await call(api.post("/vendors/me", { payout_account: " ABA 111 222 333 ", phone: "012 345 678" }, dara.auth))).status
        ).toBe(200)
        expect((await call(api.post("/vendors/me", { name: "Dara Silk" }, dara.auth))).status).toBe(200)
        // Moving it again needs the password again, and clearing it too.
        expect((await call(api.post("/vendors/me", { payout_account: "ABA 999 888 777" }, dara.auth))).status).toBe(400)
        expect((await call(api.post("/vendors/me", { payout_account: null }, dara.auth))).status).toBe(400)
      })

      it("tells the shop's team and the staff when the account changes", async () => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        await api.post(
          "/vendors/me",
          { payout_account: "ABA 111 222 333", current_password: "vendor-pass-1" },
          dara.auth
        )
        const notifications = await getContainer().resolve(Modules.NOTIFICATION).listNotifications({})
        const email = notifications.find((n) => n.template === "vendor-payout-account-changed")
        expect(email).toEqual(expect.objectContaining({ to: "dara@vendor.test", channel: "email" }))
        expect(email!.data).toEqual(
          expect.objectContaining({ shop: "Dara Crafts", old_account: "none", new_account: "…2333" })
        )
        const staff = notifications.find(
          (n) => n.channel === "telegram" && JSON.stringify(n.data).includes("Dara Crafts")
        )
        expect(staff).toBeTruthy()
        // The full account number is never in the message.
        expect(JSON.stringify(notifications.map((n) => n.data))).not.toContain("111 222")
      })

      it("shows the account to the admin and keeps it on the payout when the vendor changes it", async () => {
        const dara = await kit.signUpVendor(admin, "dara@vendor.test", "Dara Crafts")
        await api.post(
          "/vendors/me",
          { payout_account: "ABA 111 222 333", telegram: "darasilk", current_password: "vendor-pass-1" },
          dara.auth
        )
        const listed = await api.get("/admin/vendors", admin)
        expect(listed.data.vendors.find((v: { id: string }) => v.id === dara.id)).toEqual(
          expect.objectContaining({ payout_account: "ABA 111 222 333", telegram: "darasilk" })
        )

        await kit.giveProducts(dara.id, ["t-shirt"])
        const cartId = await kit.readyCart(shop, [{ handle: "t-shirt", quantity: 1 }])
        const done = await api.post(`/store/carts/${cartId}/complete-vendor`, {}, shop.store)
        const childId = done.data.vendor_orders[0].order_id
        await api.post(`/vendors/me/orders/${childId}/fulfillments`, {}, dara.auth)
        const {
          data: [parent],
        } = await kit.query().graph({
          entity: "order",
          fields: ["payment_collections.payments.id"],
          filters: { id: done.data.order.id },
        })
        await api.post(`/admin/payments/${parent.payment_collections![0]!.payments![0]!.id}/capture`, {}, admin)
        const now = new Date()
        await createVendorPayoutsWorkflow(getContainer()).run({
          input: {
            cutoff: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 2)),
            period: now.toISOString().slice(0, 7),
          },
        })
        // The vendor moves its account after the payout was made.
        await api.post(
          "/vendors/me",
          { payout_account: "ABA 555 666 777", current_password: "vendor-pass-1" },
          dara.auth
        )
        const payouts = await api.get("/admin/vendor-payouts", admin)
        expect(payouts.data.vendor_payouts).toHaveLength(1)
        expect(payouts.data.vendor_payouts[0]).toEqual(
          expect.objectContaining({
            payout_account: "ABA 111 222 333",
            vendor: expect.objectContaining({ payout_account: "ABA 555 666 777" }),
          })
        )
      })
    })
  },
})
