import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { paidOrderIds } from "../../../../lib/order-paid"

// GET /store/booking/tickets?order_id= (TASKS P3-24): an order's event
// tickets with their codes, for the order page. Only the order's owner or the
// browser that placed it (ticket-access.ts, wired in middlewares.ts).
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const orderId = typeof req.query.order_id === "string" ? req.query.order_id : ""
  if (!/^order_[A-Za-z0-9]+$/.test(orderId)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "order_id is required.")
  }
  // Codes only once the order is paid (F-171), as the email: a pay-later
  // order's tickets exist before the payment and must not be shown or used.
  if (!(await paidOrderIds(req.scope, [orderId])).has(orderId)) {
    return res.json({ tickets: [], paid: false })
  }
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "booking_ticket",
    fields: ["code", "line_item_id", "event_title", "label", "event_starts_at", "status"],
    filters: { order_id: orderId },
    pagination: { order: { created_at: "ASC" } },
  })
  res.json({ tickets: data, paid: true })
}
