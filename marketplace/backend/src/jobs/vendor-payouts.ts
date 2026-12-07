import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import {
  payoutCutoff,
  payoutDay,
  payoutPeriod,
  payoutPhase,
} from "../lib/vendor-commission"
import { MARKETPLACE_MODULE } from "../modules/marketplace"
import type MarketplaceModuleService from "../modules/marketplace/service"
import { createVendorPayoutsWorkflow } from "../workflows/marketplace/create-payouts"
import { alertOnFailure } from "@medusa-platform/medusa-core/lib/job-alert"

export const NO_PAYOUT_MESSAGE = (period: string, pending: number) =>
  `No vendor payout was made for ${period}, but ${pending} commission(s) are pending from before this month. ` +
  `Check that their orders are fulfilled and paid, or look at the worker logs.`

// Daily at 02:00 UTC (09:00 Cambodia), on the worker (TASKS P6-06). On
// MARKETPLACE_PAYOUT_DAY and the two days after it (F-190: a worker that was
// down on the day still pays) it makes last month's vendor payouts; the admin
// pays each one outside Medusa and records it (POST
// /admin/vendor-payouts/:id/pay). Running again changes nothing: one payout
// per vendor, period and currency. The day after the window it checks the
// month got a payout and fails (staff Telegram alert) when it did not.
export async function runVendorPayouts(container: MedusaContainer, now = new Date()) {
  const phase = payoutPhase(now)
  if (phase === "none") {
    return phase
  }
  const marketplace = container.resolve<MarketplaceModuleService>(MARKETPLACE_MODULE)
  if (phase === "check") {
    // The period the window made: the month before this one.
    const period = payoutPeriod(now)
    const payouts = await marketplace.listVendorPayouts({ period })
    if (!payouts.length) {
      const pending = await marketplace.listVendorCommissions(
        { status: "pending", created_at: { $lt: payoutCutoff(now) } },
        { select: ["id"] }
      )
      if (pending.length) {
        throw new Error(NO_PAYOUT_MESSAGE(period, pending.length))
      }
    }
    return phase
  }
  const { result } = await createVendorPayoutsWorkflow(container).run({
    input: { cutoff: payoutCutoff(now), period: payoutPeriod(now) },
  })
  container
    .resolve(ContainerRegistrationKeys.LOGGER)
    .info(
      `Vendor payout day ${payoutDay()} (${payoutPeriod(now)}): ${result.length} payouts` +
        (result.length
          ? `: ${result.map((p) => `${p.vendor_id} ${p.amount} ${p.currency_code} (${p.count})`).join(", ")}`
          : "")
    )
  return phase
}

// Staff Telegram alert if it fails (TASKS P1-28).
export default alertOnFailure("vendor-payouts", async (container) => {
  await runVendorPayouts(container)
})

export const config = {
  name: "vendor-payouts",
  schedule: "0 2 * * *",
}
