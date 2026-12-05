import { authenticate } from "@medusajs/framework/http"
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { requireOrderAccess } from "@medusa-platform/medusa-core/api/order-access"

// GET /store/booking/tickets?order_id= lists an order's ticket codes, which
// are the entry credential. It follows the order's own rule (F-106, as
// `GET /store/orders/:id`): only the signed-in owner, or the browser that
// placed the order (signed `x-order-access` proof); 404 for everyone else.
// This route is not a core one, so nothing sets `req.auth_context` for it:
// the first middleware reads a signed-in customer (a guest passes), the
// second hands `order_id` to the core rule as `req.params.id`. Without an
// `order_id` the route itself answers 400.
export const readOptionalCustomer = authenticate("customer", ["session", "bearer"], {
  allowUnauthenticated: true,
})

export function requireTicketOrderAccess(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const orderId = typeof req.query.order_id === "string" ? req.query.order_id : ""
  if (!orderId) {
    return next()
  }
  req.params = { ...req.params, id: orderId }
  return requireOrderAccess(req, res, next)
}
