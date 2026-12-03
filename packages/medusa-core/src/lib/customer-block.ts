import type { MedusaContainer } from "@medusajs/framework/types"
import { CUSTOMER_BLOCK_MODULE } from "../modules/customer-block"
import type CustomerBlockModuleService from "../modules/customer-block/service"

// Blocked customers (TASKS P1-24). A block is active until `blocked_until`
// (none = until unblocked).
export const BLOCKED_MESSAGE = "This account is blocked. Please contact the shop."

export type ActiveBlock = {
  id: string
  customer_id: string
  email: string
  reason: string | null
  blocked_until: Date | null
}

export function isActive(block: { blocked_until?: Date | string | null }, now = new Date()) {
  return !block.blocked_until || new Date(block.blocked_until) > now
}

// The active block for a customer id or an email, if any. Apps that don't
// register the module get none.
export async function findActiveBlock(
  container: MedusaContainer,
  by: { customerId?: string | null; email?: string | null }
): Promise<ActiveBlock | null> {
  if (!container.hasRegistration(CUSTOMER_BLOCK_MODULE)) {
    return null
  }
  const service = container.resolve<CustomerBlockModuleService>(CUSTOMER_BLOCK_MODULE)
  const filters: Record<string, string>[] = []
  if (by.customerId) filters.push({ customer_id: by.customerId })
  if (by.email?.trim()) filters.push({ email: by.email.trim().toLowerCase() })
  if (!filters.length) return null
  const blocks = await service.listCustomerBlocks({ $or: filters } as never)
  return (blocks.find((b) => isActive(b)) as ActiveBlock | undefined) ?? null
}
