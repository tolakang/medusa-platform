import type { AuthenticatedMedusaRequest } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { FULFILLMENT_FIELDS, remainingByItem } from "../../../lib/order-fulfillment"
import { parentStates } from "../../../workflows/marketplace/refund-review"

// The signed-in vendor's child orders (TASKS P6-09, P6-10): every vendor
// order route goes through here, so a vendor only ever sees and fulfils its
// own orders (someone else's answers 404, as Medusa's own routes do).

export const VENDOR_ORDER_FIELDS = [
  "id",
  "display_id",
  "status",
  "created_at",
  // No customer email (F-192): the phone and address are what delivery needs.
  "currency_code",
  "total",
  "item_total",
  "shipping_total",
  "shipping_address.first_name",
  "shipping_address.last_name",
  "shipping_address.address_1",
  "shipping_address.address_2",
  "shipping_address.city",
  "shipping_address.province",
  "shipping_address.postal_code",
  "shipping_address.country_code",
  "shipping_address.phone",
  "items.id",
  "items.title",
  "items.variant_title",
  "items.variant_sku",
  "items.quantity",
  "items.unit_price",
  "shipping_methods.name",
  "fulfillments.id",
  "fulfillments.created_at",
  "fulfillments.canceled_at",
  "fulfillments.items.line_item_id",
  "fulfillments.items.quantity",
  "fulfillments.labels.tracking_number",
  "fulfillments.labels.tracking_url",
]

// ?limit (default 50, at most 100), ?offset and ?open=true on the vendor's
// lists (F-190: they returned everything, which grows without end).
export const VendorListQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).default(0),
    open: z.enum(["true", "false"]).optional(),
    // One product by id (the portal's edit page).
    id: z.string().min(1).max(100).optional(),
  })
  .strict()

export function parseVendorList(query: unknown) {
  const parsed = VendorListQuery.safeParse(query)
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, parsed.error.issues[0].message)
  }
  return { ...parsed.data, open: parsed.data.open === "true" }
}

export async function vendorIdOf(req: AuthenticatedMedusaRequest): Promise<string> {
  const {
    data: [admin],
  } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "vendor_admin",
    fields: ["vendor.id"],
    filters: { id: req.auth_context.actor_id },
  })
  if (!admin?.vendor?.id) {
    throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Vendor not found.")
  }
  return admin.vendor.id
}

export async function vendorOrderIds(req: AuthenticatedMedusaRequest): Promise<string[]> {
  const vendorId = await vendorIdOf(req)
  const {
    data: [vendor],
  } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "vendor",
    fields: ["orders.id"],
    filters: { id: vendorId },
  })
  return (vendor?.orders ?? []).map((o) => o!.id)
}

export { remainingByItem }

/** The vendor's view of an order: what's left to fulfil, and the payout. */
export async function vendorOrders(req: AuthenticatedMedusaRequest, ids: string[]) {
  if (!ids.length) {
    return []
  }
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data: orders } = await query.graph({
    entity: "order",
    fields: VENDOR_ORDER_FIELDS,
    filters: { id: ids },
    pagination: { order: { created_at: "DESC" } },
  })
  const { data: commissions } = await query.graph({
    entity: "vendor_commission",
    fields: ["order_id", "rate", "amount", "payout_amount", "status"],
    filters: { order_id: ids },
  })
  const commissionOf = new Map(commissions.map((c) => [c.order_id, c]))
  // The customer's order: its number, payment and whether it was cancelled,
  // so a vendor doesn't ship what isn't paid (bug 2026-11-25).
  const parents = await parentStates(req.scope, ids)
  return orders.map((o) => {
    const remaining = remainingByItem(o)
    const { order_id: _o, ...commission } = commissionOf.get(o.id) ?? ({} as Record<string, unknown>)
    return {
      ...o,
      fulfillments: (o.fulfillments ?? []).filter((f) => !f?.canceled_at),
      remaining,
      fully_fulfilled: Object.values(remaining).every((q) => q === 0),
      commission: commissionOf.has(o.id) ? commission : null,
      customer_order: parents.has(o.id)
        ? {
            display_id: parents.get(o.id)!.parent_display_id,
            payment: parents.get(o.id)!.payment,
            canceled: parents.get(o.id)!.canceled,
          }
        : null,
    }
  })
}

/** One of the vendor's orders, or 404. */
export async function ownVendorOrder(req: AuthenticatedMedusaRequest, id: string) {
  const ids = await vendorOrderIds(req)
  if (!ids.includes(id)) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, `Order with id: ${id} was not found`)
  }
  const [order] = await vendorOrders(req, [id])
  return order
}

const isOpen = (o: Record<string, any>) =>
  o.status !== "canceled" && Object.values(remainingByItem(o)).some((q) => q > 0)

/**
 * One page of the vendor's orders, newest first, with the totals the portal
 * shows: `count` (all, or all open with `open`) and `open_count`. Only ids,
 * status and fulfilments are read for the whole list; the full view is built
 * for the page alone.
 */
export async function vendorOrderPage(
  req: AuthenticatedMedusaRequest,
  { limit, offset, open }: { limit: number; offset: number; open: boolean }
) {
  const ids = await vendorOrderIds(req)
  if (!ids.length) {
    return { orders: [], count: 0, total: 0, open_count: 0, limit, offset }
  }
  const { data: light } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["id", "status", "created_at", ...FULFILLMENT_FIELDS],
    filters: { id: ids },
  })
  const newestFirst = [...light].sort(
    (a, b) => new Date(b.created_at as string).getTime() - new Date(a.created_at as string).getTime()
  )
  const openCount = newestFirst.filter(isOpen).length
  const listed = open ? newestFirst.filter(isOpen) : newestFirst
  const pageIds = listed.slice(offset, offset + limit).map((o) => o.id)
  return {
    orders: await vendorOrders(req, pageIds),
    count: listed.length,
    total: newestFirst.length,
    open_count: openCount,
    limit,
    offset,
  }
}
