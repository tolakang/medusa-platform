import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { generateResetPasswordTokenWorkflow } from "@medusajs/medusa/core-flows"
import { passwordLogin } from "../../../../../../lib/customer-account"

// POST /admin/customers/:id/account/reset-password (TASKS P1-26): email the
// customer a reset link. Same core workflow as the store's reset route, so
// auth.password_reset → the usual reset email (MEDUSA_SKILL §8). The admin
// never sees the token.
export const POST = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  const account = await passwordLogin(req.scope, req.params.id)
  const { http } = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig
  await generateResetPasswordTokenWorkflow(req.scope).run({
    input: {
      entityId: account.login,
      actorType: "customer",
      provider: "emailpass",
      secret: http.jwtSecret!,
      jwtOptions: http.jwtOptions,
    },
  })
  res.status(201).json({ success: true })
}
