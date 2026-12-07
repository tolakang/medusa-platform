import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { parseVendorList, vendorOrderPage } from "../vendor-orders"

// GET /vendors/me/orders (TASKS P6-09): the signed-in vendor's orders (its
// child orders), newest first, with what's left to fulfil and its payout.
// ?limit, ?offset and ?open=true (only orders still to fulfil); `count` is
// the total of that list, `open_count` the orders still to fulfil (F-190).
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  res.json(await vendorOrderPage(req, parseVendorList(req.query)))
}
