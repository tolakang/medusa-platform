import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { adminHeaders } from "../../utils/admin";
import { call, setupB2b } from "../../utils/b2b";
import { companyJoinCode } from "../../../src/utils/company-invite";
import { loadCompanyOrders } from "../../../src/utils/load-b2b-buyer";

jest.setTimeout(240 * 1000);

// F-231 (audit WA4): removing an employee really removes them (link and
// customer group), they can be added or join again, and what a moved employee
// ordered for the old company stays with the old company.
medusaIntegrationTestRunner({
  env: { JWT_SECRET: "supersecret" },
  testSuite: ({ api, getContainer }) => {
    describe("employee removal (F-231)", () => {
      let b2b: Awaited<ReturnType<typeof setupB2b>>;

      beforeEach(async () => {
        process.env.WHOLESALE_REQUIRE_LOGIN = "false";
        b2b = await setupB2b(api, getContainer());
      });

      const employeeIdOf = async (adminToken: string, customerId: string) => {
        const res = await api.get("/store/companies/me/employees", b2b.store(adminToken));
        return res.data.employees.find(
          (e: any) => e.customer_id === customerId || e.customer?.id === customerId
        )?.id as string;
      };

      const join = (companyId: string, email: string, token: string) =>
        call(
          api.post(
            "/store/companies/join",
            { join_code: companyJoinCode(companyId, email) },
            b2b.store(token)
          )
        );

      it("a removed employee leaves the company's customer group and can join again", async () => {
        const company = await b2b.company();
        // The company's own group (its price lists), before anyone joins.
        const group = (
          await api.post("/admin/customer-groups", { name: "Acme prices" }, adminHeaders)
        ).data.customer_group;
        await api.post(
          `/admin/companies/${company.id}/customer-group`,
          { group_id: group.id },
          adminHeaders
        );
        const admin = await b2b.employee(company.id, { is_admin: true });
        const worker = await b2b.employee(company.id);
        const query = getContainer().resolve(ContainerRegistrationKeys.QUERY);
        const {
          data: [withGroup],
        } = await query.graph({
          entity: "company",
          fields: ["id", "customer_group.id"],
          filters: { id: company.id },
        });
        const groupId = (withGroup as any).customer_group?.id as string;
        expect(groupId).toBeTruthy();
        const groupsOf = async () =>
          (
            await query.graph({
              entity: "customer",
              fields: ["id", "groups.id"],
              filters: { id: worker.customer.id },
            })
          ).data[0].groups.map((g: any) => g.id);
        expect(await groupsOf()).toContain(groupId);

        const employeeId = await employeeIdOf(admin.token, worker.customer.id);
        const removed = await call(
          api.delete(`/store/companies/me/employees/${employeeId}`, b2b.store(admin.token))
        );
        expect(removed.status).toEqual(200);
        expect(await groupsOf()).not.toContain(groupId);
        expect(
          (await call(api.get("/store/companies/me", b2b.store(worker.token)))).status
        ).toEqual(403);

        // The same colleague joins again with a new code.
        const again = await join(company.id, worker.customer.email, worker.token);
        expect(again.status).toEqual(200);
        expect(await groupsOf()).toContain(groupId);
        expect(
          (await call(api.get("/store/companies/me", b2b.store(worker.token)))).status
        ).toEqual(200);
      });

      it("the store admin removes an employee and adds them again", async () => {
        const company = await b2b.company();
        const admin = await b2b.employee(company.id, { is_admin: true });
        const worker = await b2b.employee(company.id);
        const employeeId = await employeeIdOf(admin.token, worker.customer.id);
        const removed = await call(
          api.delete(`/admin/companies/${company.id}/employees/${employeeId}`, adminHeaders)
        );
        expect(removed.status).toEqual(200);
        const added = await call(
          api.post(
            `/admin/companies/${company.id}/employees`,
            { customer_id: worker.customer.id },
            adminHeaders
          )
        );
        expect(added.status).toEqual(200);
      });

      it("an employee who moves keeps their old orders out of the new company", async () => {
        const oldCo = await b2b.company();
        const newCo = await b2b.company();
        const oldAdmin = await b2b.employee(oldCo.id, { is_admin: true });
        const newAdmin = await b2b.employee(newCo.id, { is_admin: true });
        const mover = await b2b.employee(oldCo.id);

        const cart = (await b2b.cart(mover.token, 1)).data.cart;
        const { order } = await b2b.checkout(cart.id, mover.token);
        expect(order).toBeTruthy();
        // The subscribers (company link, invoice) run in the background.
        await new Promise((resolve) => setTimeout(resolve, 1500));

        const employeeId = await employeeIdOf(oldAdmin.token, mover.customer.id);
        await api.delete(`/store/companies/me/employees/${employeeId}`, b2b.store(oldAdmin.token));
        const moved = await join(newCo.id, mover.customer.email, mover.token);
        expect(moved.status).toEqual(200);

        // The new company's admin can't read the old company's order or invoice...
        for (const path of [`/store/orders/${order.id}`, `/store/orders/${order.id}/invoice`]) {
          expect((await call(api.get(path, b2b.store(newAdmin.token)))).status).toEqual(404);
        }
        // ...the old company's admin still can, although its buyer left...
        for (const path of [`/store/orders/${order.id}`, `/store/orders/${order.id}/invoice`]) {
          expect((await call(api.get(path, b2b.store(oldAdmin.token)))).status).toEqual(200);
        }
        // ...and the order doesn't count against the new company's credit.
        const newOrders = await loadCompanyOrders(getContainer(), newCo.id);
        expect(newOrders.map((o) => o?.id)).not.toContain(order.id);
        const oldOrders = await loadCompanyOrders(getContainer(), oldCo.id);
        expect(oldOrders.map((o) => o?.id)).toContain(order.id);
      });
    });
  },
});
