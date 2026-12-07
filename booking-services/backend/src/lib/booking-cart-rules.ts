// Rules for booking line items (TASKS P3-05). Pure functions, so they're
// unit-tested on their own (src/lib/__tests__/booking-cart-rules.unit.spec.ts);
// src/workflows/hooks/booking-cart.ts loads the data and applies them.
// Metadata keys come from add-booking-to-cart (P3-04).

export const BOOKING_METADATA_KEYS = [
  "booking_id",
  "booking_resource_id",
  "booking_starts_at",
  "booking_ends_at",
  // Seats on a departure (P3-23): the line's quantity must match.
  "booking_seats",
] as const

/** The places a booking line is for: its seats (P3-23), else 1. */
export function bookingSeatsOf(metadata: BookingItemMetadata): number {
  const n = Number(metadata?.booking_seats)
  return Number.isInteger(n) && n >= 1 ? n : 1
}

export type BookingItemMetadata = Record<string, unknown> | null | undefined

export type BookingRow = {
  id: string
  status: string
  cart_id: string | null
  // The cart line the hold was made with (set right after the line is added).
  line_item_id?: string | null
  resource_id: string
  starts_at: Date | string
  ends_at: Date | string
  hold_expires_at: Date | string | null
}

export function bookingIdOf(metadata: BookingItemMetadata): string | null {
  const id = metadata?.booking_id
  return typeof id === "string" && id.length > 0 ? id : null
}

const sameInstant = (a: unknown, b: Date | string) =>
  typeof a === "string" && new Date(a).getTime() === new Date(b).getTime()

// Is this booking the one the line item claims, held for this cart?
// Returns a customer-facing message, or null when it matches.
export function bookingItemMismatch(
  metadata: BookingItemMetadata,
  booking: BookingRow | undefined,
  cartId: string,
  lineItemId?: string
): string | null {
  if (!booking || booking.cart_id !== cartId) {
    return "This booking isn't held for this cart. Please choose the time again."
  }
  if (
    metadata?.booking_resource_id !== booking.resource_id ||
    !sameInstant(metadata?.booking_starts_at, booking.starts_at) ||
    !sameInstant(metadata?.booking_ends_at, booking.ends_at)
  ) {
    return "This booking's details don't match its hold. Please choose the time again."
  }
  // A hold belongs to the line the server made for it (F-167). A line added
  // again after the first one was removed (a plain variant with copied
  // metadata, or a trip or rental at its base price instead of its priced
  // one) is refused: only the original line, or none yet, may carry it.
  if (booking.line_item_id && booking.line_item_id !== lineItemId) {
    return BOOKING_LINE_MESSAGE
  }
  return null
}

export type HoldState =
  | "valid" // pending and not expired, or already confirmed (a retried checkout)
  | "expired_hold" // pending, but hold_expires_at has passed: re-check the slot
  | "released" // cancelled or expired: the slot is gone

export function holdState(booking: BookingRow, now: Date): HoldState {
  if (booking.status === "confirmed") {
    return "valid"
  }
  if (booking.status === "pending") {
    if (!booking.hold_expires_at || new Date(booking.hold_expires_at).getTime() > now.getTime()) {
      return "valid"
    }
    return "expired_hold"
  }
  return "released"
}

// Booking items keep the places they were booked for (TASKS F-045): one,
// or the seats of a departure (P3-23); their booking metadata can't change.
export const BOOKING_QUANTITY_MESSAGE =
  "A booking is for the places you chose. To change them, remove it and book again."

export function bookingItemUpdateProblem(
  current: BookingItemMetadata,
  update: { quantity?: unknown; metadata?: BookingItemMetadata }
): string | null {
  if (!bookingIdOf(current)) {
    return null
  }
  if (update.quantity !== undefined && Number(update.quantity) !== bookingSeatsOf(current)) {
    return BOOKING_QUANTITY_MESSAGE
  }
  if (update.metadata !== undefined) {
    // Every key the server put on the line stays as it is (F-175): the old
    // check covered the five time keys only, so an update that left them
    // alone but dropped `booking_pass_id` made a pass booking a free one (the
    // line stays $0, the credit is never taken).
    for (const key of new Set([...BOOKING_METADATA_KEYS, ...Object.keys(current ?? {})])) {
      if (JSON.stringify(update.metadata?.[key]) !== JSON.stringify(current?.[key])) {
        return "A booking's time can't be changed in the cart. Remove it and book again."
      }
    }
  }
  return null
}

// A service's length (F-167). The variant says how long it is
// (`metadata.duration_minutes`, 5 to 720: one variant per length, each with
// its own price), so a booking's length must be that, not whatever the
// request's `ends_at` says. Trips by the hour or zone, rentals and quotes set
// their own length and price and are left out.
export const BOOKING_LINE_MESSAGE =
  "This booking belongs to another line of your cart. Remove it and book the time again."
export const BOOKING_LENGTH_MESSAGE =
  "This time doesn't match the length of the service you chose. Choose the time again."
export const BOOKING_VARIANT_MESSAGE =
  "This booking isn't for this service on this calendar. Remove it and book again."

export function variantMinutes(metadata: BookingItemMetadata): number | null {
  const n = Number(metadata?.duration_minutes)
  return Number.isInteger(n) && n >= 5 && n <= 720 ? n : null
}

/** A line whose length and price don't come from the variant's own length. */
export function ownsItsLength(metadata: BookingItemMetadata): boolean {
  // Trips and rentals are told apart by their product (`owns_length`), not by
  // metadata a request could forge; a quote is checked by the workflow.
  return !!metadata?.booking_quote_id
}

/**
 * Does the booking line match its hold's variant? The line's variant must be
 * one the hold's calendar offers, and (for a fixed-length service) the hold
 * must be as long as that variant says. Returns a message or null.
 */
export function bookingVariantMismatch(
  line: BookingItemMetadata,
  variant: { metadata?: BookingItemMetadata; resource_ids: string[]; owns_length?: boolean } | undefined,
  booking: { resource_id: string; starts_at: Date | string; ends_at: Date | string }
): string | null {
  if (!variant || !variant.resource_ids.includes(booking.resource_id)) {
    return BOOKING_VARIANT_MESSAGE
  }
  const minutes = variantMinutes(variant.metadata)
  if (minutes !== null && !variant.owns_length && !ownsItsLength(line)) {
    const length = new Date(booking.ends_at).getTime() - new Date(booking.starts_at).getTime()
    if (length !== minutes * 60_000) {
      return BOOKING_LENGTH_MESSAGE
    }
  }
  return null
}
