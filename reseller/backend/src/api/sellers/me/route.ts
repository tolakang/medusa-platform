import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { z } from "@medusajs/framework/zod"
import { SELLER_MODULE } from "../../../modules/seller"
import {
  announcePayoutChange,
  assertSellerPassword,
  movesPayout,
} from "../../../lib/seller-payout-account"
import SellerModuleService from "../../../modules/seller/service"
import { isValidPhone, normalizePhone, PHONE_MESSAGE } from "@medusa-platform/medusa-core/lib/phone"

// GET /sellers/me (plan §9.5; TASKS P5-03): the signed-in seller and their
// sales channel. P5-06 adds products and commissions.
const meOf = async (req: AuthenticatedMedusaRequest) => {
  const {
    data: [seller],
  } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph(
    {
      entity: "seller",
      fields: [
        "id",
        "handle",
        "name",
        "email",
        "domain",
        "status",
        "commission_rate",
        "phone",
        "telegram",
        "payout_bank_name",
        "payout_account_name",
        "payout_account_number",
        "sales_channel.id",
        "sales_channel.name",
      ],
      filters: { id: req.auth_context.actor_id },
    },
    { throwIfKeyNotFound: true }
  )
  return seller
}

export const GET = async (req: AuthenticatedMedusaRequest, res: MedusaResponse) => {
  res.json({ seller: await meOf(req) })
}

// Empty text clears the field.
const Optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value === undefined ? undefined : value || null))

// POST /sellers/me (gap review 2026-11-24): the seller changes their shop
// name, contact details (phone, Telegram) and where they are paid (bank or
// ABA account). Domain, handle and rate stay the shop owner's.
export const PostSellerMe = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    // Digits only, as checkout phones (medusa-core lib/phone; browser test 2026-11-26).
    // Stored as "+855 12 345 678" whatever was typed, as booking's walk-ins.
    phone: Optional(40)
      .refine((value) => isValidPhone(value), PHONE_MESSAGE)
      .transform((value) => (value === undefined ? undefined : normalizePhone(value))),
    telegram: Optional(64),
    payout_bank_name: Optional(80),
    payout_account_name: Optional(120),
    payout_account_number: Optional(40),
    // Needed to change the payout details (F-218), checked here, not in the portal.
    current_password: z.string().min(1).max(200).optional(),
  })
  .strict()

export const POST = async (req: AuthenticatedMedusaRequest<z.infer<typeof PostSellerMe>>, res: MedusaResponse) => {
  const { current_password, ...rest } = req.validatedBody
  const changes = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== undefined)
  )
  const sellers = req.scope.resolve<SellerModuleService>(SELLER_MODULE)
  const before = await sellers.retrieveSeller(req.auth_context.actor_id)
  // Where the seller is paid needs their current password, like changing the
  // password does (F-218, Reseller audit RA4): a stolen token alone can't
  // redirect the next payout. The seller and the staff are told.
  const moves = movesPayout(rest, before)
  if (moves) {
    await assertSellerPassword(req.scope, req.auth_context.auth_identity_id, current_password)
  }
  await sellers.updateSellers({ id: req.auth_context.actor_id, ...changes })
  if (moves) {
    await announcePayoutChange(req.scope, before, before, { ...before, ...changes })
  }
  res.json({ seller: await meOf(req) })
}
