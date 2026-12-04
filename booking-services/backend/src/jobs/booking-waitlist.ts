import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { notifyWaitlistWorkflow } from "../workflows/booking-waitlist"
import { alertOnFailure } from "@medusa-platform/medusa-core/lib/job-alert"

// Every 15 minutes, on the worker (TASKS P3-29): email the people waiting for
// a day that has a free time again. Catches every way a time frees up
// (cancelled, hold run out, moved, new hours) without hooking each one.
async function bookingWaitlist(container: MedusaContainer) {
  const { result } = await notifyWaitlistWorkflow(container).run({ input: {} })
  if (result.length) {
    container.resolve(ContainerRegistrationKeys.LOGGER).info(`Waitlist emails sent: ${result.length}.`)
  }
}

// Staff Telegram alert if it fails (TASKS P1-28).
export default alertOnFailure("booking-waitlist", bookingWaitlist)

export const config = {
  name: "booking-waitlist",
  schedule: "*/15 * * * *",
}
