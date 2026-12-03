import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { customerAccount } from "../../../../../lib/customer-account"

// GET /admin/customers/:id/account (TASKS P1-26): how the customer signs in
// and whether the email is verified. /admin/* requires an admin user.
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const { auth_identity_id: _id, ...account } = await customerAccount(req.scope, req.params.id)
  // Whether this app asks customers to verify their email at sign-in
  // (http.authVerificationsPerActor), so the admin knows if it matters.
  const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig
  const perActor = (http as { authVerificationsPerActor?: Record<string, unknown[]> }).authVerificationsPerActor
  res.json({ account: { ...account, verification_required: !!perActor?.customer?.length } })
}
