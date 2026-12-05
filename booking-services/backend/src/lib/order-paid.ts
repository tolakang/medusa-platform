import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MathBN } from "@medusajs/framework/utils"

// One answer to "is this order paid?" (F-170, F-171): the payments captured
// cover the order's total (MEDUSA_SKILL §6, "What an order still owes"). Used
// by the partner payout, the ticket door and listing, and pass use, so the
// rule can't differ between them. A $0 order is paid.

type OrderPayments = {
  status?: string | null
  total?: unknown
  payment_collections?: ({ captured_amount?: unknown } | null | undefined)[] | null
}

/** The fields `orderIsPaid` reads. */
export const ORDER_PAID_FIELDS = ["status", "total", "payment_collections.captured_amount"] as const

export function orderIsPaid(order: OrderPayments | null | undefined): boolean {
  // A cancelled order is not paid, whatever was captured, so its tickets and
  // passes stop working with no write to them (F-171).
  if (!order || order.status === "canceled") {
    return false
  }
  const captured = (order.payment_collections ?? []).reduce(
    (sum, pc) => MathBN.add(sum, (pc?.captured_amount ?? 0) as number),
    MathBN.convert(0)
  )
  return !MathBN.lt(captured, (order.total ?? 0) as number)
}

/** Which of these orders are paid. An order that can't be found is not. */
export async function paidOrderIds(container: MedusaContainer, orderIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(orderIds.filter(Boolean))]
  if (!ids.length) {
    return new Set()
  }
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["id", ...ORDER_PAID_FIELDS],
    filters: { id: ids },
  })
  return new Set(data.filter((o) => orderIsPaid(o as OrderPayments)).map((o) => o.id))
}
