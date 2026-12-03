import { z } from "@medusajs/framework/zod"

// POST /admin/customers/:id/block (TASKS P1-24): an optional reason (shown to
// staff only) and an optional end date (ISO); none = until unblocked.
export const PostAdminCustomerBlock = z
  .object({
    reason: z.string().max(500).nullish(),
    blocked_until: z.string().datetime({ offset: true }).nullish(),
  })
  .strict()

export type PostAdminCustomerBlockType = z.infer<typeof PostAdminCustomerBlock>
