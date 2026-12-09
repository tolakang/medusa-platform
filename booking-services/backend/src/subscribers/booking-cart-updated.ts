import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { CartWorkflowEvents, ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { BOOKING_MODULE } from "../modules/booking"
import type BookingModuleService from "../modules/booking/service"

// A customer who takes a booking out of the cart frees its time at once (F-260,
// found on the local staging): the hold used to stay for BOOKING_HOLD_MINUTES, so
// the same customer picking the same time again, in the same cart, got "This time
// is no longer available" and nobody else could book it for up to 15 minutes.
// The store's delete-line-item workflow has no hook but emits `cart.updated`
// (core-flows delete-line-items), so this subscriber releases the cart's pending
// holds whose line is gone. A hold without a line yet (add-booking-to-cart sets
// `line_item_id` right after it makes the line) and the carts that became an
// order are left alone. Released holds become `expired`, as the minute job's do.
export default async function bookingCartUpdatedHandler({ event: { data }, container }: SubscriberArgs<{ id: string }>) {
  const booking = container.resolve<BookingModuleService>(BOOKING_MODULE)
  const holds = await booking.listBookings({ cart_id: data.id, status: "pending" }, { select: ["id", "line_item_id"] })
  const withLine = holds.filter((h) => !!h.line_item_id)
  if (!withLine.length) {
    return
  }
  const {
    data: [cart],
  } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: ["id", "completed_at", "items.id"],
    filters: { id: data.id },
  })
  if (!cart || cart.completed_at) {
    return
  }
  const present = new Set((cart.items ?? []).filter(Boolean).map((i) => i!.id))
  const gone = withLine.filter((h) => !present.has(h.line_item_id as string))
  if (gone.length) {
    await booking.updateBookings(gone.map((h) => ({ id: h.id, status: "expired" as const })))
  }
}

export const config: SubscriberConfig = { event: CartWorkflowEvents.UPDATED }
