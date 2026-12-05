import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { setCartDepositWorkflow } from "../workflows/booking-deposits"
import { extendBookingHoldsWorkflow } from "../workflows/extend-booking-holds"

// Holds a visitor may start per minute from one IP (F-169): generous for people,
// slow for a script that holds every slot. A code constant, not a setting.
export const HOLD_LIMIT_PER_MINUTE = 30

// TASKS P3-06: before a payment session is created for a cart, renew the
// cart's booking holds (extend-booking-holds). If renewing fails, the payment
// still goes ahead: checkout re-checks every slot anyway (P3-05), and a
// failed renewal must not block a customer who can still pay.
export async function extendBookingHoldsBeforePayment(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const {
    data: [collection],
  } = await query.graph({
    entity: "payment_collection",
    fields: ["cart.id", "payment_sessions.status"],
    filters: { id: req.params.id },
  })
  const found = collection as { cart?: { id?: string }; payment_sessions?: ({ status?: string } | null)[] } | undefined
  const cartId = found?.cart?.id
  // A customer who is already paying keeps the longer renewal limit (F-169).
  const payment_open = (found?.payment_sessions ?? []).some(
    (s) => s?.status === "pending" || s?.status === "requires_more" || s?.status === "authorized"
  )
  if (cartId) {
    try {
      await extendBookingHoldsWorkflow(req.scope).run({ input: { cart_id: cartId, payment_open } })
    } catch (e) {
      req.scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`Booking holds of cart ${cartId} were not renewed: ${(e as { message?: string })?.message}`)
    }
  }
  next()
}

// TASKS P3-26: before a payment session is created for a cart with deposit
// services, the payment collection's amount becomes what is due now (the
// session takes it). A cart without deposits is left as Medusa set it.
export async function setDepositBeforePayment(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  try {
    await setCartDepositWorkflow(req.scope).run({ input: { payment_collection_id: req.params.id } })
    next()
  } catch (e) {
    next(e)
  }
}
