import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { adminHeaders } from "../utils/admin";
import { call, setupB2b } from "../utils/b2b";

jest.setTimeout(240 * 1000);

// F-232 (audit A, WA5, WA6, WA10, WA11): categories don't list products for
// guests, quote messages are bounded and only on open quotes, company input is
// validated, and the new indexes exist.
medusaIntegrationTestRunner({
  env: { JWT_SECRET: "supersecret" },
  testSuite: ({ api, getContainer }) => {
    describe("wholesale hardening (F-232)", () => {
      let b2b: Awaited<ReturnType<typeof setupB2b>>;

      beforeEach(async () => {
        process.env.WHOLESALE_REQUIRE_LOGIN = "false";
        b2b = await setupB2b(api, getContainer());
        process.env.WHOLESALE_REQUIRE_LOGIN = "true";
      });

      afterAll(() => {
        process.env.WHOLESALE_REQUIRE_LOGIN = "false";
      });

      it("WA5: a guest gets categories without their products; an approved buyer gets them", async () => {
        const fields = "fields=id,name,products.title,products.variants";
        const guest = await call(api.get(`/store/product-categories?${fields}`, b2b.store()));
        expect(guest.status).toEqual(200);
        expect(guest.data.product_categories.length).toBeGreaterThan(0);
        expect(JSON.stringify(guest.data)).not.toContain('"sku"');
        expect(guest.data.product_categories.every((c: any) => !c.products?.length)).toBe(true);

        const company = await b2b.company();
        const buyer = await b2b.employee(company.id);
        const own = await call(api.get(`/store/product-categories?${fields}`, b2b.store(buyer.token)));
        expect(own.status).toEqual(200);
        expect(JSON.stringify(own.data)).toContain('"sku"');

        // A signed-in customer without an approved company is a guest here.
        const loner = await b2b.register();
        const lone = await call(api.get(`/store/product-categories?${fields}`, b2b.store(loner.token)));
        expect(JSON.stringify(lone.data)).not.toContain('"sku"');

        // The storefront's footer asks with `*products`: no products for a guest either.
        const star = await call(
          api.get("/store/product-categories?fields=id,name,*products", b2b.store())
        );
        expect(star.status).toEqual(200);
        expect(star.data.product_categories.every((c: any) => !c.products?.length)).toBe(true);

        // Plain category lists are unchanged.
        const plain = await call(api.get("/store/product-categories", b2b.store()));
        expect(plain.status).toEqual(200);
      });

      it("WA6: quote messages are bounded and only on open quotes", async () => {
        process.env.WHOLESALE_REQUIRE_LOGIN = "false";
        const company = await b2b.company();
        const buyer = await b2b.employee(company.id, { is_admin: true });
        const cart = (await b2b.cart(buyer.token, 2)).data.cart;
        const { quote } = (
          await api.post("/store/quotes", { cart_id: cart.id }, b2b.store(buyer.token))
        ).data;
        const say = (body: Record<string, unknown>) =>
          call(api.post(`/store/quotes/${quote.id}/messages`, body, b2b.store(buyer.token)));

        expect((await say({ text: "" })).status).toEqual(400);
        expect((await say({ text: "   " })).status).toEqual(400);
        expect((await say({ text: "x".repeat(2001) })).status).toEqual(400);
        expect((await say({ text: "Can you do 5%?", item_id: "nonsense" })).status).toEqual(400);
        const itemId = quote.draft_order.items[0].id;
        expect((await say({ text: "Can you do 5%?", item_id: itemId })).status).toEqual(200);
        expect((await say({ text: "x".repeat(2000) })).status).toEqual(200);

        // The merchant's side has the same bound.
        const adminLong = await call(
          api.post(`/admin/quotes/${quote.id}/messages`, { text: "x".repeat(2001) }, adminHeaders)
        );
        expect(adminLong.status).toEqual(400);

        await api.post(`/admin/quotes/${quote.id}/send`, {}, adminHeaders);
        await api.post(`/store/quotes/${quote.id}/accept`, {}, b2b.store(buyer.token));
        const closed = await say({ text: "Thanks!" });
        expect(closed.status).toEqual(400);
        expect(closed.data.message).toContain("closed");
      });

      it("WA11: company sign-up and edits validate email, currency and logo", async () => {
        const post = async (body: Record<string, unknown>) => {
          const who = await b2b.register();
          return call(api.post("/store/companies", body, b2b.store(who.token)));
        };
        const ok = { name: "Acme", email: "Acme@Example.com", currency_code: "EUR" };
        expect((await post({ ...ok, email: "not-an-email" })).status).toEqual(400);
        expect((await post({ ...ok, currency_code: "euro" })).status).toEqual(400);
        expect((await post({ ...ok, currency_code: "jpy" })).status).toEqual(400);
        expect((await post({ ...ok, logo_url: "javascript:alert(1)" })).status).toEqual(400);
        expect((await post({ ...ok, name: "" })).status).toEqual(400);
        expect((await post({ ...ok, name: "x".repeat(201) })).status).toEqual(400);

        const created = await post({ ...ok, logo_url: "https://example.com/logo.png" });
        expect(created.status).toEqual(200);
        expect(created.data.company.email).toEqual("acme@example.com");
        expect(created.data.company.currency_code).toEqual("eur");
      });

      it("WA10: the new indexes exist", async () => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const rows = await pg.raw("select indexname from pg_indexes");
        const names = (rows.rows ?? rows).map((r: any) => r.indexname);
        for (const name of [
          "IDX_quote_customer_id",
          "IDX_quote_cart_id",
          "IDX_approval_cart_id",
          "IDX_approval_status_cart_id",
          "IDX_invoice_company_id",
        ]) {
          expect(names).toContain(name);
        }
      });
    });
  },
});
