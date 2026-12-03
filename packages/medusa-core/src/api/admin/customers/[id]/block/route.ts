import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { findActiveBlock } from "../../../../../lib/customer-block"
import { blockCustomerWorkflow, unblockCustomerWorkflow } from "../../../../../workflows/customer-block"
import type { PostAdminCustomerBlockType } from "./validators"

// GET / POST / DELETE /admin/customers/:id/block (TASKS P1-24): the
// customer's active block, block (or change the block), unblock. /admin/*
// requires an admin user (MEDUSA_SKILL §7).

export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  res.json({ block: await findActiveBlock(req.scope, { customerId: req.params.id }) })
}

export const POST = async (
  req: AuthenticatedMedusaRequest<PostAdminCustomerBlockType>,
  res: MedusaResponse
) => {
  const { result } = await blockCustomerWorkflow(req.scope).run({
    input: {
      customer_id: req.params.id,
      reason: req.validatedBody.reason ?? null,
      blocked_until: req.validatedBody.blocked_until ?? null,
      blocked_by: req.auth_context?.actor_id ?? null,
    },
  })
  res.json({ block: result })
}

export const DELETE = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const { result } = await unblockCustomerWorkflow(req.scope).run({
    input: { customer_id: req.params.id },
  })
  res.json(result)
}
