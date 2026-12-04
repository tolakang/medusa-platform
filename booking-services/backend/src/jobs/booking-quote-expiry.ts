import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { expireQuotesWorkflow } from "../workflows/expire-quotes"
import { alertOnFailure } from "@medusa-platform/medusa-core/lib/job-alert"

// Every hour, on the worker (TASKS P3-27 follow-up): priced quotes past their
// date become expired.
async function bookingQuoteExpiry(container: MedusaContainer) {
  const { result } = await expireQuotesWorkflow(container).run({ input: {} })
  if (result.length) {
    container.resolve(ContainerRegistrationKeys.LOGGER).info(`Quotes expired: ${result.length}.`)
  }
}

// Staff Telegram alert if it fails (TASKS P1-28).
export default alertOnFailure("booking-quote-expiry", bookingQuoteExpiry)

export const config = {
  name: "booking-quote-expiry",
  schedule: "40 * * * *",
}
