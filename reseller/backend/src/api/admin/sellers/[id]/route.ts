import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { updateSellerWorkflow } from "../../../../workflows/seller/update-seller"
import { SELLER_FIELDS, withInviteCode } from "../route"
import type { PostAdminSellerUpdateType } from "../validators"

const sellerById = async (req: AuthenticatedMedusaRequest, id: string) => {
  const {
    data: [seller],
  } = await req.scope
    .resolve(ContainerRegistrationKeys.QUERY)
    .graph({ entity: "seller", fields: SELLER_FIELDS, filters: { id } })
  if (!seller) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Seller not found")
  }
  return withInviteCode(seller)
}

// GET /admin/sellers/:id (TASKS F-081).
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  res.json({ seller: await sellerById(req, req.params.id) })
}

// POST /admin/sellers/:id (TASKS F-081): activate (`status: "active"`) or
// suspend a seller, or change their name, domain or commission rate
// (updateSellerWorkflow).
export const POST = async (
  req: AuthenticatedMedusaRequest<PostAdminSellerUpdateType>,
  res: MedusaResponse
) => {
  const seller = await sellerById(req, req.params.id)
  // Who changed a seller's status, rate, hold or domain (F-214): money
  // settings leave a line in the log with the admin user.
  req.scope
    .resolve(ContainerRegistrationKeys.LOGGER)
    .info(
      `Admin ${req.auth_context?.actor_id ?? "?"} updated seller ${seller.id}: ${JSON.stringify(req.validatedBody)}`
    )
  await updateSellerWorkflow(req.scope).run({
    input: { id: seller.id, ...req.validatedBody },
  })
  res.json({ seller: await sellerById(req, seller.id) })
}
