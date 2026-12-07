import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { isWebUrl, WEB_URL_MESSAGE } from "@medusa-platform/medusa-core/lib/web-url"
import { MARKETPLACE_MODULE } from "../../../modules/marketplace"
import type MarketplaceModuleService from "../../../modules/marketplace/service"
import {
  announcePayoutAccountChange,
  assertVendorPassword,
  sameAccount,
} from "../../../lib/vendor-payout-account"
import { vendorResponse } from "../../vendor-auth"
import { vendorIdOf } from "./vendor-orders"

// GET /vendors/me (TASKS P6-03): the signed-in vendor admin and their vendor,
// including its status, so a pending vendor can see it waits for approval.
export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  res.json(await vendorResponse(req.scope, req.auth_context.actor_id))
}

// POST /vendors/me (gap review 2026-11-24): the vendor changes its shop name
// or logo. The shop address (handle) stays, so links keep working.
export const PostVendorMe = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    logo: z.string().trim().url().max(500).refine(isWebUrl, WEB_URL_MESSAGE).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    phone: z.string().trim().regex(/^[0-9+\-() ]{6,30}$/, "Enter a phone number.").nullable().optional(),
    telegram: z.string().trim().max(64).nullable().optional(),
    payout_account: z.string().trim().max(300).nullable().optional(),
    // Needed to change payout_account (F-191), checked here, not in the portal.
    current_password: z.string().min(1).max(200).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "Send a field to change." })

export const POST = async (req: AuthenticatedMedusaRequest<z.infer<typeof PostVendorMe>>, res: MedusaResponse) => {
  const id = await vendorIdOf(req)
  if (!id) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Vendor not found")
  }
  const { current_password, ...changes } = req.validatedBody
  const marketplace = req.scope.resolve<MarketplaceModuleService>(MARKETPLACE_MODULE)
  const before = await marketplace.retrieveVendor(id, { select: ["id", "payout_account"] })
  const moves =
    changes.payout_account !== undefined && !sameAccount(changes.payout_account, before.payout_account)
  if (moves) {
    await assertVendorPassword(req.scope, req.auth_context.auth_identity_id, current_password)
  }
  if (Object.keys(changes).length) {
    await marketplace.updateVendors({ id, ...changes })
  }
  if (moves) {
    const {
      data: [vendor],
    } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "vendor",
      fields: ["id", "name", "email", "admins.email"],
      filters: { id },
    })
    await announcePayoutAccountChange(
      req.scope,
      vendor,
      before.payout_account ?? null,
      changes.payout_account ?? null
    )
  }
  res.json(await vendorResponse(req.scope, req.auth_context.actor_id))
}
