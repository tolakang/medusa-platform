import { MiddlewareRoute } from "@medusajs/medusa";
import { orderTransferRoutes, requireOrderAccessWith } from "@medusa-platform/medusa-core/api/order-access";
import { loadBuyer, orderCompanyId } from "../../../utils/load-b2b-buyer";

// GET /store/orders/:id: Medusa answers anyone with the id (name, address,
// phone). Only the order's customer, an admin of the buyer's company (the
// same rule as the invoice PDF, assertCanSeeOrderInvoice), or the browser that
// placed it (signed x-order-access proof); 404 otherwise.
const requireOrderAccess = requireOrderAccessWith(async (scope, order, customerId) => {
  // F-231: the company the order was placed for, not its customer's company today.
  const [viewer, orderCompany] = await Promise.all([
    loadBuyer(scope, customerId),
    orderCompanyId(scope, order),
  ]);
  const company = viewer?.employee?.company?.id;
  return !!viewer?.employee?.is_admin && !!company && company === orderCompany;
});

export const storeOrdersMiddlewares: MiddlewareRoute[] = [
  {
    method: ["GET"],
    matcher: "/store/orders/:id",
    middlewares: [requireOrderAccess],
  },
  // Medusa's order transfer routes answer any signed-in customer with the
  // whole order (F-134); no app transfers orders.
  ...(orderTransferRoutes() as MiddlewareRoute[]),
];
