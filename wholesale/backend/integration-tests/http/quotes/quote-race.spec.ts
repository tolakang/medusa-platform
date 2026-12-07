import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { adminHeaders } from "../../utils/admin";
import { call, setupB2b } from "../../utils/b2b";

jest.setTimeout(240 * 1000);

// F-230 (audit A, WA1-WA3): quotes can't be rejected after acceptance, one
// cart gets one live quote even under parallel requests, and a cart that is
// already an order or is empty can't be quoted.
medusaIntegrationTestRunner({
  env: { JWT_SECRET: "supersecret" },
  testSuite: ({ api, getContainer }) => {
    describe("quote races and states (F-230)", () => {
      let b2b: Awaited<ReturnType<typeof setupB2b>>;

      beforeEach(async () => {
        // The shared setup reads the catalog as a guest.
        process.env.WHOLESALE_REQUIRE_LOGIN = "false";
        b2b = await setupB2b(api, getContainer());
      });

      const buyerWithCart = async (quantity = 2) => {
        const company = await b2b.company();
        const buyer = await b2b.employee(company.id, { is_admin: true });
        const cart = (await b2b.cart(buyer.token, quantity)).data.cart;
        return { buyer, cart };
      };

      it("WA2: parallel quote requests for one cart make one quote", async () => {
        const { buyer, cart } = await buyerWithCart();
        const results = await Promise.all(
          [1, 2, 3].map(() =>
            call(api.post("/store/quotes", { cart_id: cart.id }, b2b.store(buyer.token)))
          )
        );
        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        const list = await api.get("/store/quotes", b2b.store(buyer.token));
        expect(list.data.count).toEqual(1);
      });

      it("WA1: an accepted quote can't be rejected, and its cart can't be quoted again", async () => {
        const { buyer, cart } = await buyerWithCart();
        const { quote } = (
          await api.post("/store/quotes", { cart_id: cart.id }, b2b.store(buyer.token))
        ).data;
        await api.post(`/admin/quotes/${quote.id}/send`, {}, adminHeaders);
        const accepted = await call(
          api.post(`/store/quotes/${quote.id}/accept`, {}, b2b.store(buyer.token))
        );
        expect(accepted.status).toEqual(200);

        const rejected = await call(
          api.post(`/store/quotes/${quote.id}/reject`, {}, b2b.store(buyer.token))
        );
        expect(rejected.status).toEqual(400);
        expect(rejected.data.message).toContain("Cannot reject quote");

        const again = await call(
          api.post("/store/quotes", { cart_id: cart.id }, b2b.store(buyer.token))
        );
        expect(again.status).toBeGreaterThanOrEqual(400);

        const after = await api.get(`/store/quotes/${quote.id}`, b2b.store(buyer.token));
        expect(after.data.quote.status).toEqual("accepted");
      });

      it("WA1: a rejected quote can't be rejected again; an open one can", async () => {
        const { buyer, cart } = await buyerWithCart();
        const { quote } = (
          await api.post("/store/quotes", { cart_id: cart.id }, b2b.store(buyer.token))
        ).data;
        const first = await call(
          api.post(`/store/quotes/${quote.id}/reject`, {}, b2b.store(buyer.token))
        );
        expect(first.status).toEqual(200);
        const second = await call(
          api.post(`/store/quotes/${quote.id}/reject`, {}, b2b.store(buyer.token))
        );
        expect(second.status).toEqual(400);
      });

      it("WA3: a cart that became an order can't be quoted", async () => {
        const { buyer, cart } = await buyerWithCart(1);
        const { order } = await b2b.checkout(cart.id, buyer.token);
        expect(order).toBeTruthy();
        const res = await call(
          api.post("/store/quotes", { cart_id: cart.id }, b2b.store(buyer.token))
        );
        expect(res.status).toEqual(400);
        expect(res.data.message).toContain("already ordered");
      });

      it("WA3: an empty cart can't be quoted", async () => {
        const company = await b2b.company();
        const buyer = await b2b.employee(company.id, { is_admin: true });
        const empty = await call(
          api.post("/store/carts", { region_id: b2b.regionId }, b2b.store(buyer.token))
        );
        const res = await call(
          api.post("/store/quotes", { cart_id: empty.data.cart.id }, b2b.store(buyer.token))
        );
        expect(res.status).toEqual(400);
        expect(res.data.message).toContain("Add items");
      });
    });
  },
});
