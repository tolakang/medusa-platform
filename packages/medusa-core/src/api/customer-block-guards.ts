import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { BLOCKED_MESSAGE, findActiveBlock } from "../lib/customer-block"

// Blocked customers are refused (TASKS P1-24). Wired in each app's
// middlewares.ts on core routes; project middlewares run after the core's own
// authenticate, so req.auth_context is set there (MEDUSA_SKILL §7).

function refuse(res: MedusaResponse) {
  return res.status(403).json({ type: "not_allowed", message: BLOCKED_MESSAGE })
}

// POST /auth/customer/emailpass: refused by the email typed, before the
// password is checked (a block isn't secret from its owner).
export async function refuseBlockedSignIn(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  try {
    const email = (req.body as { email?: unknown } | undefined)?.email
    if (typeof email === "string" && (await findActiveBlock(req.scope, { email }))) {
      return refuse(res)
    }
  } catch (e) {
    return next(e)
  }
  next()
}

// Signed-in customer routes (/store/customers/me*, carts, orders): refused for
// a blocked customer's token, whatever way they signed in (password, Google).
export async function refuseBlockedCustomer(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  try {
    const ctx = req.auth_context
    if (ctx?.actor_type === "customer" && ctx.actor_id && (await findActiveBlock(req.scope, { customerId: ctx.actor_id }))) {
      return refuse(res)
    }
  } catch (e) {
    return next(e)
  }
  next()
}

// Whether the cart's buyer is blocked: the signed-in customer, else the cart's
// customer, and the cart's email (a guest cart with a blocked customer's email).
async function isCartBlocked(
  req: AuthenticatedMedusaRequest,
  cart: { email?: string | null; customer_id?: string | null } | undefined
) {
  const customerId =
    req.auth_context?.actor_type === "customer" ? req.auth_context.actor_id : cart?.customer_id
  return !!(await findActiveBlock(req.scope, { customerId, email: cart?.email }))
}

// POST /store/carts/:id/complete: also refused for a guest cart whose email
// belongs to a blocked customer.
export async function refuseBlockedCheckout(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({
      entity: "cart",
      fields: ["id", "email", "customer_id"],
      filters: { id: req.params.id },
    })
    if (await isCartBlocked(req, data[0])) {
      return refuse(res)
    }
  } catch (e) {
    return next(e)
  }
  next()
}

// POST /store/payment-collections/:id/payment-sessions: the same check before a
// payment starts (audit ecommerce-A EA2, F-135). A payment provider's callback
// (PayWay) completes the cart inside Medusa (`processPaymentWorkflow` →
// `completeCartAfterPaymentStep`) without passing through
// /store/carts/:id/complete, so a blocked buyer who could start a payment got
// an order anyway. The cart comes from the core cart ↔ payment collection link
// (field alias `cart` on payment_collection), as in requireContactBeforePayment.
export async function refuseBlockedPayment(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const {
      data: [collection],
    } = await query.graph({
      entity: "payment_collection",
      fields: ["id", "cart.id", "cart.email", "cart.customer_id"],
      filters: { id: req.params.id },
    })
    const cart = (collection as { cart?: { email?: string | null; customer_id?: string | null } } | undefined)?.cart
    if (await isCartBlocked(req, cart)) {
      return refuse(res)
    }
  } catch (e) {
    return next(e)
  }
  next()
}

export const HAS_ORDERS_MESSAGE =
  "This customer has orders, so deleting them would leave orders without their customer. Block them instead."

// DELETE /admin/customers/:id (TASKS P1-26): refused while the customer has
// orders; the admin blocks them instead (the Access card). Customers without
// orders (abandoned sign-ups, spam accounts) can still be deleted.
export async function refuseDeletingCustomerWithOrders(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  try {
    const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({
      entity: "order",
      fields: ["id"],
      filters: { customer_id: req.params.id },
      pagination: { take: 1 },
    })
    if (data.length) {
      return res.status(409).json({ type: "not_allowed", message: HAS_ORDERS_MESSAGE })
    }
  } catch (e) {
    return next(e)
  }
  next()
}
