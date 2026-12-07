import { ICustomerModuleService } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk";
import { COMPANY_MODULE } from "../../../modules/company";
import { ICompanyModuleService } from "../../../types";

type Removed = {
  employee_id: string;
  customer_id?: string;
  group_id?: string;
};

// F-231 (audit WA4): removing an employee soft-deleted the employee only. Its
// link to the customer stayed, so the person could never be added to (or join)
// a company again ("Cannot create multiple links between 'company' and
// 'customer'"), and they stayed in the company's customer group (its price
// lists). Now the link is dismissed and the customer leaves the group; the
// compensation puts all three back.
export const deleteEmployeesStep = createStep(
  "delete-employees",
  async (
    input: string | string[] | { id: string } | { id: string }[],
    { container }
  ): Promise<StepResponse<string[], Removed[]>> => {
    // The admin route passes `{ id, company_id }`, the store route an id.
    const ids = (Array.isArray(input) ? input : [input]).map((item) =>
      typeof item === "string" ? item : item.id
    );

    const query = container.resolve(ContainerRegistrationKeys.QUERY);
    const link = container.resolve(ContainerRegistrationKeys.LINK);
    const customers = container.resolve<ICustomerModuleService>(Modules.CUSTOMER);
    const companyModuleService =
      container.resolve<ICompanyModuleService>(COMPANY_MODULE);

    const { data: employees } = await query.graph({
      entity: "employee",
      fields: ["id", "customer.id", "company.customer_group.id"],
      filters: { id: ids },
    });

    const removed: Removed[] = [];
    for (const employee of employees) {
      const entry: Removed = {
        employee_id: employee.id,
        customer_id: employee.customer?.id,
        group_id: employee.company?.customer_group?.id,
      };
      if (entry.customer_id) {
        await link.dismiss({
          [COMPANY_MODULE]: { employee_id: entry.employee_id },
          [Modules.CUSTOMER]: { customer_id: entry.customer_id },
        });
        if (entry.group_id) {
          await customers.removeCustomerFromGroup({
            customer_id: entry.customer_id,
            customer_group_id: entry.group_id,
          });
        }
      }
      removed.push(entry);
    }

    await companyModuleService.softDeleteEmployees(ids);

    return new StepResponse(ids, removed);
  },
  async (removed: Removed[], { container }) => {
    if (!removed?.length) {
      return;
    }
    const link = container.resolve(ContainerRegistrationKeys.LINK);
    const customers = container.resolve<ICustomerModuleService>(Modules.CUSTOMER);
    const companyModuleService =
      container.resolve<ICompanyModuleService>(COMPANY_MODULE);

    await companyModuleService.restoreEmployees(removed.map((r) => r.employee_id));
    for (const entry of removed) {
      if (!entry.customer_id) {
        continue;
      }
      await link.create({
        [COMPANY_MODULE]: { employee_id: entry.employee_id },
        [Modules.CUSTOMER]: { customer_id: entry.customer_id },
      });
      if (entry.group_id) {
        await customers.addCustomerToGroup({
          customer_id: entry.customer_id,
          customer_group_id: entry.group_id,
        });
      }
    }
  }
);
