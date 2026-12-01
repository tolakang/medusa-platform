// Refund → staff Telegram alert and customer notice, from the shared core
// (BUILD_PLAN.md §4.1, §4.2; owner 2026-11-15, 2026-12-01). A refund from a
// booking or package cancel already reaches the customer in the cancel email
// (subscribers/booking-cancelled, booking-package-cancelled), or the customer
// cancelled it themselves, so its notes (workflows/cancel-booking.ts,
// cancel-package.ts) get the staff alert only.
import { refundedHandler } from "@medusa-platform/medusa-core/subscribers/payment-refunded-alert"
export { config } from "@medusa-platform/medusa-core/subscribers/payment-refunded-alert"

export const BOOKING_CANCEL_REFUND_NOTE_PREFIXES = ["Booking ", "Event package "]

export default refundedHandler({ skipCustomerNotePrefixes: BOOKING_CANCEL_REFUND_NOTE_PREFIXES })
