import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import {
  createDefaultsWorkflow,
  createShippingProfilesWorkflow,
} from "@medusajs/medusa/core-flows"
import jwt from "jsonwebtoken"
import seedInitialData from "../../src/scripts/seed-initial-data"
import seed from "../../src/scripts/seed"
import { POS_MODULE } from "../../src/modules/pos"
import type PosModuleService from "../../src/modules/pos/service"
import { posCheckoutWorkflow } from "../../src/workflows/pos-checkout"
import { openPosShiftWorkflow } from "../../src/workflows/pos-shift"
import { levelAt, stockAt } from "../helpers/pos-stock"

// Checkout guards (audit 2026-12-05, F-154 to F-156): a promotion's usage
// limit counts till sales, only published products of the register's channel
// are sold, and a sale is refused when its total differs from the one the till
// showed.
jest.setTimeout(300 * 1000)

const SECRET = "supersecret"
const PASSWORD = "cashier-pass-123"

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("POS checkout guards", () => {
      const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } })
      const fail = (p: Promise<unknown>): Promise<{ status: number; data?: { message?: string } }> =>
        p.then(() => ({ status: 200 })).catch((e) => e.response)

      const setup = async () => {
        const container = getContainer()
        await createShippingProfilesWorkflow(container).run({
          input: { data: [{ name: "Default Shipping Profile", type: "default" }] },
        })
        await createDefaultsWorkflow(container).run()
        await seedInitialData({ container })
        await seed({ container })

        const user = await container.resolve(Modules.USER).createUsers({ email: "admin@example.com" })
        const identity = await container.resolve(Modules.AUTH).createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: user.email }],
          app_metadata: { user_id: user.id },
        })
        const admin = bearer(
          jwt.sign({ actor_id: user.id, actor_type: "user", auth_identity_id: identity.id }, SECRET, { expiresIn: "1d" })
        )
        const { data: invited } = await api.post("/admin/pos/cashiers", { name: "Sokha", email: "sokha@example.com" }, admin)
        const { data: reg } = await api.post("/auth/cashier/emailpass/register", { email: "sokha@example.com", password: PASSWORD })
        await api.post("/pos/cashiers/accept", { invite_code: invited.invite_code }, bearer(reg.token))
        const { data: login } = await api.post("/auth/cashier/emailpass", { email: "sokha@example.com", password: PASSWORD })
        const cashier = bearer(login.token)

        const [store] = await container.resolve(Modules.STORE).listStores({})
        const [location] = await container.resolve(Modules.STOCK_LOCATION).listStockLocations({ name: "Phnom Penh" })
        const { data: created } = await api.post(
          "/admin/pos/registers",
          { name: "Front till", code: "PP-1", stock_location_id: location.id, sales_channel_id: store.default_sales_channel_id },
          admin
        )
        const { data: opened } = await api.post("/pos/shifts/open", { register_id: created.register.id, opening_cash: 0 }, cashier)
        const {
          data: [variant],
        } = await container
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "product_variant", fields: ["id"], filters: { sku: "SHIRT-L-BLACK" } })
        await stockAt(container, variant.id, location.id, 20)
        return { container, cashier, store, location, shift: opened.shift, variant }
      }

      it("a till sale uses up a promotion's usage limit (F-154)", async () => {
        const { container, cashier, shift, variant } = await setup()
        const promotions = container.resolve(Modules.PROMOTION)
        await promotions.createPromotions({
          code: "ONCE",
          type: "standard",
          status: "active",
          application_method: { type: "percentage", target_type: "order", allocation: "across", value: 10, currency_code: "usd" },
          campaign: { name: "Once", campaign_identifier: "once", budget: { type: "usage", limit: 1 } },
        })
        const used = async () => {
          const [campaign] = await promotions.listCampaigns({ campaign_identifier: ["once"] }, { relations: ["budget"] })
          return Number(campaign.budget?.used ?? 0)
        }
        const body = { shift_id: shift.id, items: [{ variant_id: variant.id, quantity: 1 }], payment_method: "cash", promo_codes: ["ONCE"] }
        expect(await used()).toEqual(0)

        const first = await api.post("/pos/checkout", body, cashier)
        expect(first.status).toEqual(201)
        expect(Number(first.data.order.discount_total)).toBeGreaterThan(0)
        expect(await used()).toEqual(1)

        // The code is spent: the second sale gets no discount from it.
        const second = await api.post("/pos/checkout", body, cashier)
        expect(second.status).toEqual(201)
        expect(Number(second.data.order.discount_total)).toEqual(0)
        expect(await used()).toEqual(1)
      })

      it("sells only published products of the register's sales channel (F-155)", async () => {
        const { container, cashier, shift, variant, store } = await setup()
        const query = container.resolve(ContainerRegistrationKeys.QUERY)
        const {
          data: [v],
        } = await query.graph({ entity: "product_variant", fields: ["id", "product_id"], filters: { id: variant.id } })
        const items = [{ variant_id: variant.id, quantity: 1 }]
        const sell = () => fail(api.post("/pos/checkout", { shift_id: shift.id, items, payment_method: "cash" }, cashier))
        const preview = () => fail(api.post("/pos/checkout/preview", { shift_id: shift.id, items }, cashier))
        const orders = container.resolve(Modules.ORDER)
        const [, before] = await orders.listAndCountOrders({})

        await container.resolve(Modules.PRODUCT).updateProducts(v.product_id as string, { status: "draft" })
        for (const r of [await sell(), await preview()]) {
          expect(r.status).toEqual(400)
          expect(r.data?.message).toContain("is not sold at this register")
        }
        await container.resolve(Modules.PRODUCT).updateProducts(v.product_id as string, { status: "published" })

        await container.resolve(ContainerRegistrationKeys.LINK).dismiss({
          [Modules.PRODUCT]: { product_id: v.product_id as string },
          [Modules.SALES_CHANNEL]: { sales_channel_id: store.default_sales_channel_id },
        })
        for (const r of [await sell(), await preview()]) {
          expect(r.status).toEqual(400)
          expect(r.data?.message).toContain("is not sold at this register")
        }
        const [, after] = await orders.listAndCountOrders({})
        expect(after).toEqual(before)
      })

      it("refuses a sale whose total differs from the one the till showed (F-156)", async () => {
        const { container, cashier, shift, variant, location } = await setup()
        const items = [{ variant_id: variant.id, quantity: 2 }]
        const { data } = await api.post("/pos/checkout/preview", { shift_id: shift.id, items }, cashier)
        const total = data.preview.total as number
        const orders = container.resolve(Modules.ORDER)
        const [, before] = await orders.listAndCountOrders({})
        const level = await levelAt(container, variant.id, location.id)

        const wrong = await fail(
          api.post("/pos/checkout", { shift_id: shift.id, items, payment_method: "card", expected_total: total - 1 }, cashier)
        )
        expect(wrong.status).toEqual(400)
        expect(wrong.data?.message).toContain("The price changed from")
        const [, after] = await orders.listAndCountOrders({})
        expect(after).toEqual(before)
        const levelAfter = await levelAt(container, variant.id, location.id)
        expect(levelAfter).toEqual(level)

        const ok = await api.post("/pos/checkout", { shift_id: shift.id, items, payment_method: "card", expected_total: total }, cashier)
        expect(ok.status).toEqual(201)
        expect(Number(ok.data.order.total)).toBeCloseTo(total, 2)
        // Without expected_total the sale goes through as before.
        const plain = await api.post("/pos/checkout", { shift_id: shift.id, items, payment_method: "cash" }, cashier)
        expect(plain.status).toEqual(201)
      })
    })
  },
})
