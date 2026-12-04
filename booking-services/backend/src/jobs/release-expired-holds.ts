import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { releaseExpiredHoldsWorkflow } from "../workflows/release-expired-holds"
import { alertOnFailure } from "@medusa-platform/medusa-core/lib/job-alert"

// TASKS P3-09: every minute, expired booking holds are released.
async function releaseExpiredHolds(container: MedusaContainer) {
  const { result } = await releaseExpiredHoldsWorkflow(container).run({ input: {} })
  if (result.length) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .info(`Released ${result.length} expired booking hold(s).`)
  }
}

// Staff Telegram alert if it fails (TASKS P1-28).
export default alertOnFailure("release-expired-booking-holds", releaseExpiredHolds)

export const config = {
  name: "release-expired-booking-holds",
  schedule: "* * * * *",
}
