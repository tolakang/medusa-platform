import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { sendBalanceRemindersWorkflow } from "../workflows/send-balance-reminders"
import { alertOnFailure } from "@medusa-platform/medusa-core/lib/job-alert"

// Every hour, on the worker (TASKS P3-26): balance reminders due now.
async function bookingBalanceReminders(container: MedusaContainer) {
  const { result } = await sendBalanceRemindersWorkflow(container).run({ input: {} })
  if (result.length) {
    container.resolve(ContainerRegistrationKeys.LOGGER).info(`Balance reminders sent: ${result.length}.`)
  }
}

// Staff Telegram alert if it fails (TASKS P1-28).
export default alertOnFailure("booking-balance-reminders", bookingBalanceReminders)

export const config = {
  name: "booking-balance-reminders",
  schedule: "15 * * * *",
}
