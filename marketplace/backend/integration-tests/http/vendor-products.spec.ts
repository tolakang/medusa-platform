import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { confirmVendorEmail } from "../helpers/vendor-email"
import { EXISTING_INVENTORY_MESSAGE } from "../../src/api/marketplace-guards"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import {
  createDefaultsWorkflow,
  createShippingProfilesWorkflow,
} from "@medusajs/medusa/core-flows"
import { VENDOR_PENDING_MESSAGE } from "../../src/api/vendor-auth"
import { VENDOR_PRODUCT_NEEDS_APPROVAL_MESSAGE } from "../../src/lib/vendor-product-status"

jest.setTimeout(120 * 1000)

// TASKS P6-04 (plan §9.6): create-vendor-product as in the official Vendors
// example: the product goes into the store's default sales channel and is
// linked to the vendor; it stays unpublished until the marketplace publishes
// it while MARKETPLACE_REQUIRE_PRODUCT_APPROVAL is on (F-075).
medusaIntegrationTestRunner({
  env: { SHOPPER_IP_SECRET: "test-ip-secret" },
  testSuite: ({ api, getContainer }) => {
    describe("vendor products (TASKS P6-04)", () => {
      let admin: { headers: Record<string, string> }
      let defaultChannelId: string
      let ip = 0

      const call = (request: Promise<any>) =>
        request.then(
          (res) => res,
          (err) => err.response
        )
      const freshIp = () => ({
        "x-shopper-ip-secret": "test-ip-secret",
        "x-shopper-ip": `10.1.${Math.floor(++ip / 250)}.${(ip % 250) + 1}`,
      })
      const bearer = (token?: string): { headers: Record<string, string> } => ({
        headers: { ...freshIp(), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      })

      beforeEach(async () => {
        const container = getContainer()
        await createShippingProfilesWorkflow(container).run({
          input: { data: [{ name: "Default Shipping Profile", type: "default" }] },
        })
        await createDefaultsWorkflow(container).run()
        const {
          data: [store],
        } = await container
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "store", fields: ["default_sales_channel_id"] })
        defaultChannelId = store.default_sales_channel_id!

        const email = "admin@marketplace.test"
        const user = await container.resolve(Modules.USER).createUsers({ email })
        await container.resolve(Modules.AUTH).createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: email }],
          app_metadata: { user_id: user.id },
        })
        await container
          .resolve(Modules.AUTH)
          .updateProvider("emailpass", { entity_id: email, password: "supersecret1" })
        const { data } = await api.post("/auth/user/emailpass", {
          email,
          password: "supersecret1",
        })
        admin = bearer(data.token)
      })

      // Sign up a vendor, optionally approve it, and sign in.
      const vendor = async (email: string, name: string, approved = true) => {
        const password = "vendor-pass-1"
        const reg = await api.post(
          "/auth/vendor/emailpass/register",
          { email, password },
          { headers: freshIp() }
        )
        const created = await api.post("/vendors", { name }, bearer(reg.data.token))
        await confirmVendorEmail(getContainer(), email)
        if (approved) {
          await api.post(
            `/admin/vendors/${created.data.vendor.id}`,
            { status: "active" },
            admin
          )
        }
        const login = await api.post(
          "/auth/vendor/emailpass",
          { email, password },
          { headers: freshIp() }
        )
        return { id: created.data.vendor.id as string, auth: bearer(login.data.token) }
      }

      const product = (title: string, extra: Record<string, unknown> = {}) => ({
        title,
        options: [{ title: "Size", values: ["One size"] }],
        variants: [
          {
            title: "One size",
            sku: `${title.toUpperCase().replace(/\s+/g, "-")}-1`,
            options: { Size: "One size" },
            prices: [{ amount: 25, currency_code: "usd" }],
          },
        ],
        ...extra,
      })

      it("an approved vendor adds a draft product in the default channel, linked to it", async () => {
        const dara = await vendor("dara@vendor.test", "Dara Crafts")
        const res = await call(api.post("/vendors/products", product("Silk Scarf"), dara.auth))
        expect(res.status).toBe(201)
        expect(res.data.product).toEqual(
          expect.objectContaining({ title: "Silk Scarf", status: "draft" })
        )
        expect(res.data.product.variants[0]).toEqual(
          expect.objectContaining({ sku: "SILK-SCARF-1" })
        )

        const {
          data: [stored],
        } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product",
            fields: ["id", "vendor.id", "sales_channels.id"],
            filters: { id: res.data.product.id },
          })
        expect(stored.vendor?.id).toBe(dara.id)
        expect(stored.sales_channels?.map((c) => c?.id)).toEqual([defaultChannelId])
      })

      it("refuses sales channels and other admin-only fields (F-192)", async () => {
        const dara = await vendor("dara@vendor.test", "Dara Crafts")
        const refused = await call(
          api.post(
            "/vendors/products",
            product("Basket", { sales_channels: [{ id: "sc_someone_elses" }] }),
            dara.auth
          )
        )
        expect(refused.status).toBe(400)
        // Its product always goes into the store's default channel.
        const res = await call(api.post("/vendors/products", product("Basket"), dara.auth))
        expect(res.status).toBe(201)
        const {
          data: [stored],
        } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "product",
            fields: ["sales_channels.id"],
            filters: { id: res.data.product.id },
          })
        expect(stored.sales_channels?.map((c) => c?.id)).toEqual([defaultChannelId])
      })

      it("can't publish while approval is required; proposed marks it for review", async () => {
        const dara = await vendor("dara@vendor.test", "Dara Crafts")
        const published = await call(
          api.post("/vendors/products", product("Mat", { status: "published" }), dara.auth)
        )
        expect(published.status).toBe(400)
        expect(published.data.message).toBe(VENDOR_PRODUCT_NEEDS_APPROVAL_MESSAGE)
        const proposed = await call(
          api.post("/vendors/products", product("Mat", { status: "proposed" }), dara.auth)
        )
        expect(proposed.status).toBe(201)
        expect(proposed.data.product.status).toBe("proposed")
        // Nothing public until the marketplace publishes it.
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "product", fields: ["id"], filters: { status: "published" } })
        expect(data).toEqual([])
      })

      it("publishes at once when approval is switched off", async () => {
        const before = process.env.MARKETPLACE_REQUIRE_PRODUCT_APPROVAL
        process.env.MARKETPLACE_REQUIRE_PRODUCT_APPROVAL = "false"
        try {
          const dara = await vendor("dara@vendor.test", "Dara Crafts")
          const res = await call(
            api.post("/vendors/products", product("Mat", { status: "published" }), dara.auth)
          )
          expect(res.status).toBe(201)
          expect(res.data.product.status).toBe("published")
        } finally {
          if (before === undefined) {
            delete process.env.MARKETPLACE_REQUIRE_PRODUCT_APPROVAL
          } else {
            process.env.MARKETPLACE_REQUIRE_PRODUCT_APPROVAL = before
          }
        }
      })

      it("an edit publishes when approval is switched off (owner 2026-11-25)", async () => {
        const before = process.env.MARKETPLACE_REQUIRE_PRODUCT_APPROVAL
        process.env.MARKETPLACE_REQUIRE_PRODUCT_APPROVAL = "false"
        try {
          const dara = await vendor("dara@vendor.test", "Dara Crafts")
          const created = await call(api.post("/vendors/products", product("Mat"), dara.auth))
          const id = created.data.product.id
          const listed = await call(api.get("/vendors/products", dara.auth))
          expect(listed.data.approval_required).toBe(false)
          const edited = await call(
            api.post(`/vendors/products/${id}`, { title: "Woven mat", status: "published" }, dara.auth)
          )
          expect(edited.status).toBe(200)
          expect(edited.data.product).toEqual(expect.objectContaining({ title: "Woven mat", status: "published" }))
          const {
            data: [stored],
          } = await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({ entity: "product", fields: ["status"], filters: { id } })
          expect(stored.status).toBe("published")
        } finally {
          if (before === undefined) {
            delete process.env.MARKETPLACE_REQUIRE_PRODUCT_APPROVAL
          } else {
            process.env.MARKETPLACE_REQUIRE_PRODUCT_APPROVAL = before
          }
        }
      })

      it("offers and accepts only currencies a region sells in (bug 2026-11-25)", async () => {
        await getContainer().resolve(Modules.REGION).createRegions({ name: "Cambodia", currency_code: "usd" })
        const dara = await vendor("dara@vendor.test", "Dara Crafts")
        expect((await call(api.get("/vendors/products", dara.auth))).data.currencies).toEqual(["usd"])
        const khr = product("Riel mat", {
          variants: [{ title: "One", options: { Size: "One size" }, prices: [{ amount: 40000, currency_code: "khr" }] }],
        })
        const refused = await call(api.post("/vendors/products", khr, dara.auth))
        expect(refused.status).toBe(400)
        expect(refused.data.message).toMatch(/No region sells in KHR/)
        const ok = await call(api.post("/vendors/products", product("Mat"), dara.auth))
        expect(ok.status).toBe(201)
        const edit = await call(
          api.post(`/vendors/products/${ok.data.product.id}`, { price: { amount: 1, currency_code: "khr" } }, dara.auth)
        )
        expect(edit.status).toBe(400)
      })

      it("refuses a variant linked to an existing inventory item (review 2, A1)", async () => {
        const dara = await vendor("dara@crafts.test", "Dara Crafts")
        const body = product("Borrowed stock")
        ;(body.variants[0] as Record<string, unknown>).inventory_items = [
          { inventory_item_id: "iitem_someone_else", required_quantity: 1 },
        ]
        const res = await call(api.post("/vendors/products", body, dara.auth))
        expect(res.status).toBe(400)
        expect(res.data.message).toEqual(EXISTING_INVENTORY_MESSAGE)
      })

      it("lists only the vendor's own products", async () => {
        const dara = await vendor("dara@vendor.test", "Dara Crafts")
        const sok = await vendor("sok@vendor.test", "Sok Goods")
        await api.post("/vendors/products", product("Scarf"), dara.auth)
        await api.post("/vendors/products", product("Basket"), dara.auth)
        await api.post("/vendors/products", product("Lamp"), sok.auth)

        const mine = await call(api.get("/vendors/products", dara.auth))
        expect(mine.status).toBe(200)
        expect(mine.data.products.map((p: { title: string }) => p.title).sort()).toEqual([
          "Basket",
          "Scarf",
        ])
        expect(mine.data.count).toBe(2)
        const theirs = await call(api.get("/vendors/products", sok.auth))
        expect(theirs.data.products.map((p: { title: string }) => p.title)).toEqual(["Lamp"])
      })

      it("refuses a bad body, a pending vendor and other actors", async () => {
        const dara = await vendor("dara@vendor.test", "Dara Crafts")
        expect((await call(api.post("/vendors/products", {}, dara.auth))).status).toBe(400)
        expect(
          (
            await call(
              api.post("/vendors/products", product("X", { status: "rejected" }), dara.auth)
            )
          ).status
        ).toBe(400)

        const pending = await vendor("new@vendor.test", "New Shop", false)
        const res = await call(api.post("/vendors/products", product("Y"), pending.auth))
        expect(res.status).toBe(403)
        expect(res.data.message).toBe(VENDOR_PENDING_MESSAGE)

        expect((await call(api.post("/vendors/products", product("Z"), admin))).status).toBe(401)
        expect((await call(api.get("/vendors/products"))).status).toBe(401)
      })

      it("an edit of a published product goes off sale before its price changes (F-190)", async () => {
        const sok = await vendor("sok@vendor.test", "Sok Weaves")
        const mat = await call(api.post("/vendors/products", product("Mat"), sok.auth))
        const scarf = await call(api.post("/vendors/products", product("Scarf"), sok.auth))
        await api.post(`/admin/vendor-products/${mat.data.product.id}/review`, { action: "publish" }, admin)
        // The price step fails (that SKU belongs to another variant); the
        // product is already back in review, so the old price is never on
        // sale next to a half-applied edit.
        const clash = await call(
          api.post(
            `/vendors/products/${mat.data.product.id}`,
            { price: { amount: 99, currency_code: "usd" }, sku: scarf.data.product.variants[0].sku },
            sok.auth
          )
        )
        expect(clash.status).toBeGreaterThanOrEqual(400)
        const listed = (await call(api.get("/vendors/products", sok.auth))).data.products.find(
          (p: { id: string }) => p.id === mat.data.product.id
        )
        expect(listed.status).toBe("proposed")
        expect(listed.variants[0].prices).toEqual([expect.objectContaining({ amount: 25 })])
      })

      it("a vendor fixes a rejected product, sends it again, and deletes a draft; a published one is refused", async () => {
        const sok = await vendor("sok@vendor.test", "Sok Weaves")
        const created = await call(api.post("/vendors/products", product("Krama", { status: "proposed" }), sok.auth))
        const id = created.data.product.id
        await api.post(`/admin/vendor-products/${id}/review`, { action: "reject", note: "Add real photos." }, admin)
        const listed = await call(api.get("/vendors/products", sok.auth))
        const rejected = listed.data.products.find((p: { id: string }) => p.id === id)
        expect(rejected.status).toBe("rejected")
        expect(rejected.metadata?.rejection_note).toBe("Add real photos.")

        const edited = await call(api.post(`/vendors/products/${id}`, { title: "Krama scarf", status: "proposed" }, sok.auth))
        expect(edited.status).toBe(200)
        const again = (await call(api.get("/vendors/products", sok.auth))).data.products.find((p: { id: string }) => p.id === id)
        expect(again).toEqual(expect.objectContaining({ title: "Krama scarf", status: "proposed" }))
        expect(again.metadata?.rejection_note).toBeUndefined()
        const publish = await call(api.post(`/vendors/products/${id}`, { status: "published" }, sok.auth))
        expect(publish.status).toBe(400)
        expect(publish.data.message).toBe(VENDOR_PRODUCT_NEEDS_APPROVAL_MESSAGE)
        expect((await call(api.get("/vendors/products", sok.auth))).data.approval_required).toBe(true)

        // Another vendor can't touch it.
        const other = await vendor("vy@vendor.test", "Vy Pots")
        expect((await call(api.post(`/vendors/products/${id}`, { title: "Mine" }, other.auth))).status).toBe(404)
        expect((await call(api.delete(`/vendors/products/${id}`, other.auth))).status).toBe(404)

        // Published: an edit (here the price) sends it back to review; it
        // can't be deleted while on sale.
        await api.post(`/admin/vendor-products/${id}/review`, { action: "publish" }, admin)
        expect((await call(api.delete(`/vendors/products/${id}`, sok.auth))).status).toBe(400)
        const repriced = await call(
          api.post(`/vendors/products/${id}`, { price: { amount: 30, currency_code: "usd" }, sku: "KRAMA-2" }, sok.auth)
        )
        expect(repriced.status).toBe(200)
        expect(repriced.data.product.status).toBe("proposed")
        const after = (await call(api.get("/vendors/products", sok.auth))).data.products.find((p: { id: string }) => p.id === id)
        expect(after.variants[0].sku).toBe("KRAMA-2")
        expect(after.variants[0].prices).toEqual([expect.objectContaining({ amount: 30, currency_code: "usd" })])

        const draft = await call(api.post("/vendors/products", product("Basket"), sok.auth))
        expect((await call(api.delete(`/vendors/products/${draft.data.product.id}`, sok.auth))).data.deleted).toBe(true)
      })
    })
  },
})
