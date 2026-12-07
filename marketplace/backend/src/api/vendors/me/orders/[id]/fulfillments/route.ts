import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils"
import { createOrderFulfillmentWorkflow, createOrderShipmentWorkflow } from "@medusajs/medusa/core-flows"
import { z } from "@medusajs/framework/zod"
import { isWebUrl, WEB_URL_MESSAGE } from "@medusa-platform/medusa-core/lib/web-url"
import { ownVendorOrder } from "../../../vendor-orders"

export const NOTHING_TO_FULFIL_MESSAGE = "Everything in this order is already fulfilled."
export const CUSTOMER_CANCELED_MESSAGE =
  "The customer's order was canceled. Don't ship it; ask the marketplace."

// POST /vendors/me/orders/:id/fulfillments (TASKS P6-09, P6-10): the vendor
// fulfils what's left of its own order, with Medusa's
// createOrderFulfillmentWorkflow (it takes the stock reserved for the child
// order's items, P6-05, and uses the shipping option copied from the
// customer's order). Someone else's order answers 404.
// Optional (gap review 2026-11-24): a tracking number and link, and only some
// items (default: everything left).
export const PostVendorFulfillment = z
  .object({
    tracking_number: z.string().trim().min(1).max(100).optional(),
    tracking_url: z.string().trim().url().max(500).refine(isWebUrl, WEB_URL_MESSAGE).optional(),
    items: z
      .array(z.object({ id: z.string().min(1), quantity: z.number().int().min(1) }))
      .min(1)
      .max(100)
      .optional(),
  })
  .strict()

export const POST = async (
  req: AuthenticatedMedusaRequest<z.infer<typeof PostVendorFulfillment>>,
  res: MedusaResponse
) => {
  // One at a time per order (F-192): a double click or a repeated request
  // can't both pass the "what is left" check and fulfil an item twice.
  await req.scope
    .resolve(Modules.LOCKING)
    .execute(`vendor-fulfil:${req.params.id}`, () => fulfil(req, res), { timeout: 10, expire: 60 })
}

async function fulfil(
  req: AuthenticatedMedusaRequest<z.infer<typeof PostVendorFulfillment>>,
  res: MedusaResponse
) {
  const body = req.validatedBody ?? {}
  const order = await ownVendorOrder(req, req.params.id)
  if (order.status === "canceled") {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This order is canceled.")
  }
  // The customer's order was canceled but this one could not be (the cancel
  // cascade keeps an order that already has a fulfilment, or failed): the
  // vendor doesn't ship it.
  if (order.customer_order?.canceled) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, CUSTOMER_CANCELED_MESSAGE)
  }
  // The same item twice in one request counts once, added up: each line is
  // checked against what is left, not each entry on its own.
  const wanted = new Map<string, number>()
  for (const i of body.items ?? []) {
    wanted.set(i.id, (wanted.get(i.id) ?? 0) + i.quantity)
  }
  const items = body.items
    ? [...wanted].map(([id, quantity]) => {
        const left = order.remaining[id] ?? 0
        if (quantity > left) {
          throw new MedusaError(MedusaError.Types.INVALID_DATA, `Only ${left} of that item are left to send.`)
        }
        return { id, quantity }
      })
    : Object.entries(order.remaining)
        .filter(([, quantity]) => quantity > 0)
        .map(([id, quantity]) => ({ id, quantity }))
  if (!items.length) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, NOTHING_TO_FULFIL_MESSAGE)
  }
  const labels = body.tracking_number
    ? { labels: [{ tracking_number: body.tracking_number, tracking_url: body.tracking_url ?? "", label_url: "" }] }
    : {}
  const { result: fulfillment } = await createOrderFulfillmentWorkflow(req.scope).run({
    input: {
      order_id: order.id,
      items,
      ...labels,
    },
  })
  // "Mark fulfilled" is the vendor handing the parcel over: record the
  // shipment too, so the customer's order page says "Shipped" (it reads
  // `shipped_at`) and Medusa's shipment events run. A failure here leaves the
  // fulfilment in place ("Being packed"); the marketplace can ship it by hand.
  try {
    await createOrderShipmentWorkflow(req.scope).run({
      // The shipment sets the fulfilment's labels (core create-shipment.js:
      // `labels: input.labels ?? []`), so the tracking goes in again.
      input: { order_id: order.id, fulfillment_id: fulfillment.id, items, ...labels },
    })
  } catch (error) {
    req.scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`Shipment of fulfilment ${fulfillment.id} (order ${order.id}) not recorded: ${(error as Error).message}`)
  }
  res.json({ order: await ownVendorOrder(req, order.id) })
}
