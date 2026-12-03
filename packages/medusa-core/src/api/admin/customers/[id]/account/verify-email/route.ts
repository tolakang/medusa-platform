import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { passwordLogin } from "../../../../../../lib/customer-account"

// POST /admin/customers/:id/account/verify-email (TASKS P1-26): an admin
// confirms the email by hand (e.g. the customer proved it by phone). Uses the
// Auth Module's own verification, so sign-in stops asking for it: request a
// verification with the "token" code provider and confirm its code at once
// (MEDUSA_SKILL §8). Already verified → nothing changes.
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const account = await passwordLogin(req.scope, req.params.id)
  if (!account.email_verified) {
    const auth = req.scope.resolve(Modules.AUTH)
    const { code } = await auth.requestAuthVerification({
      entity_id: account.login,
      entity_type: "email",
      auth_identity_id: account.auth_identity_id,
      code_provider: "token",
      metadata: { verified_by: req.auth_context?.actor_id ?? null },
    })
    await auth.confirmAuthVerification({ code: code! })
  }
  res.json({ email_verified: true })
}
