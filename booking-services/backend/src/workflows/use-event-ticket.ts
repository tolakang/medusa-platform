import { MedusaError } from "@medusajs/framework/utils"
import { createStep, createWorkflow, StepResponse, WorkflowResponse } from "@medusajs/framework/workflows-sdk"
import { paidOrderIds } from "../lib/order-paid"
import { BOOKING_MODULE } from "../modules/booking"
import type BookingModuleService from "../modules/booking/service"

// A ticket is used once, at the door (TASKS P3-24).
export const TICKET_USED_MESSAGE = "This ticket was already used"
// Only a paid order's ticket gets in (F-171): a pay-later order's tickets exist
// before the payment, and a cancelled order's still do.
export const TICKET_UNPAID_MESSAGE = "This ticket's order is not paid."

const useTicketStep = createStep(
  "use-ticket",
  async (input: { id: string }, { container }) => {
    const booking = container.resolve<BookingModuleService>(BOOKING_MODULE)
    const ticket = await booking.retrieveBookingTicket(input.id)
    if (!(await paidOrderIds(container, [ticket.order_id])).has(ticket.order_id)) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, TICKET_UNPAID_MESSAGE)
    }
    // Locked: two scans of one code can't both get in (F-172).
    const before = await booking.useTicket({ id: ticket.id })
    if (before) {
      const at = before.used_at ? new Date(before.used_at).toISOString().replace("T", " ").slice(0, 16) : ""
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, `${TICKET_USED_MESSAGE}${at ? ` (${at} UTC)` : ""}.`)
    }
    return new StepResponse(ticket.id, ticket.id)
  },
  async (id, { container }) => {
    if (id) {
      await container.resolve<BookingModuleService>(BOOKING_MODULE).updateBookingTickets({ id, status: "valid", used_at: null })
    }
  }
)

export const useEventTicketWorkflow = createWorkflow("use-event-ticket", function (input: { id: string }) {
  return new WorkflowResponse(useTicketStep(input))
})
