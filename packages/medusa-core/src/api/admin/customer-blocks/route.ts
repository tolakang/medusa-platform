import type { MedusaResponse, MedusaRequest } from "@medusajs/framework/http"
import { isActive } from "../../../lib/customer-block"
import { CUSTOMER_BLOCK_MODULE } from "../../../modules/customer-block"
import type CustomerBlockModuleService from "../../../modules/customer-block/service"

// GET /admin/customer-blocks (TASKS P1-24): the active blocks, newest first,
// for the admin's "Blocked customers" page.
export const GET = async (req: MedusaRequest, res: MedusaResponse) => {
  const service = req.scope.resolve<CustomerBlockModuleService>(CUSTOMER_BLOCK_MODULE)
  const blocks = await service.listCustomerBlocks({}, { order: { created_at: "DESC" }, take: 500 })
  res.json({ customer_blocks: blocks.filter((b) => isActive(b)) })
}
