import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { payoutCutoff, payoutDay, payoutPhase } from "../modules/seller/payout"
import { SELLER_MODULE } from "../modules/seller"
import type SellerModuleService from "../modules/seller/service"
import { sellerPayoutBatchWorkflow } from "../workflows/seller/payout"
import { alertOnFailure } from "@medusa-platform/medusa-core/lib/job-alert"

export const PAYOUT_NOT_RUN_MESSAGE = (pending: number) =>
  `The seller payout batch did not approve ${pending} commission(s) recorded before this month. ` +
  `Check the worker logs, or approve them from Sellers > Payouts.`

// Daily at 02:00 UTC (09:00 Cambodia), on the worker (TASKS P5-05). On
// RESELLER_PAYOUT_DAY and the two days after it (F-213: a worker that was down
// on the day still approves the month) it approves last month's commissions
// and logs what each seller is owed; the admin pays and records it (POST
// /admin/sellers/:id/payouts). Running again changes nothing. The day after
// the window it fails (staff Telegram alert) if due commissions of sellers not
// on hold are still pending.
export async function runSellerPayoutBatch(container: MedusaContainer, now = new Date()) {
  const phase = payoutPhase(now)
  if (phase === "none") {
    return phase
  }
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  if (phase === "check") {
    const sellers = container.resolve<SellerModuleService>(SELLER_MODULE)
    const held = (await sellers.listSellers({ payout_hold: true }, { select: ["id"] })).map((s) => s.id)
    const pending = (
      await sellers.listSellerCommissions(
        { status: "pending", created_at: { $lt: payoutCutoff(now) } },
        { select: ["id", "seller_id"] }
      )
    ).filter((commission) => !held.includes(commission.seller_id))
    if (pending.length) {
      throw new Error(PAYOUT_NOT_RUN_MESSAGE(pending.length))
    }
    return phase
  }
  const { result } = await sellerPayoutBatchWorkflow(container).run({
    input: { cutoff: payoutCutoff(now) },
  })
  logger.info(
    `Seller payout day ${payoutDay()}: approved ${result.approved} commissions` +
      (result.due.length
        ? `; due ${result.due.map((d) => `${d.seller_id} ${d.amount} ${d.currency_code} (${d.count})`).join(", ")}`
        : "")
  )
  return phase
}

// Staff Telegram alert if it fails (TASKS P1-28).
export default alertOnFailure("seller-payout-batch", async (container) => {
  await runSellerPayoutBatch(container)
})

export const config = {
  name: "seller-payout-batch",
  schedule: "0 2 * * *",
}
