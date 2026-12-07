import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { roundToCurrency } from "../../../../modules/seller/commission"
import { SELLER_MODULE } from "../../../../modules/seller"
import SellerModuleService from "../../../../modules/seller/service"
import { GetSellerCommissions } from "../../validators"

// GET /sellers/me/commissions (plan §9.5, TASKS P5-06): the seller's own
// commissions, newest first, with totals per status and currency.
export const GET = async (
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse
) => {
  // A small custom query: parsed here (MEDUSA_SKILL §7, as POS pos-query.ts).
  const parsed = GetSellerCommissions.safeParse(req.query)
  if (!parsed.success) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")
    )
  }
  const { status, limit, offset } = parsed.data
  const sellers = req.scope.resolve<SellerModuleService>(SELLER_MODULE)
  const filters = {
    seller_id: req.auth_context.actor_id,
    ...(status ? { status } : {}),
  }
  const [commissions, count] = await sellers.listAndCountSellerCommissions(filters, {
    order: { created_at: "DESC" },
    skip: offset,
    take: limit,
    select: [
      "id",
      "order_id",
      "order_total",
      "rate",
      "amount",
      "currency_code",
      "status",
      "paid_at",
      "refunded_total",
      "adjusted_base",
      "created_at",
    ],
  })

  // Totals per status and currency, summed in the database (F-216): the seller's
  // whole history is not read into memory on every request. Own module table,
  // `amount` is the exact numeric column; rounded once per status and currency.
  const { rows } = await req.scope
    .resolve(ContainerRegistrationKeys.PG_CONNECTION)
    .raw(
      `select status, currency_code, sum(amount) as total
         from seller_commission
        where seller_id = ? and deleted_at is null
        group by status, currency_code`,
      [req.auth_context.actor_id]
    )
  const totals: Record<string, Record<string, number>> = {}
  for (const row of rows as { status: string; currency_code: string; total: string }[]) {
    totals[row.status] ??= {}
    totals[row.status][row.currency_code] = roundToCurrency(row.total, row.currency_code)
  }

  res.json({ commissions, count, limit, offset, totals })
}
