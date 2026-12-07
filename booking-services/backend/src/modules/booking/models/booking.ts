import { model } from "@medusajs/framework/utils"
import { BookingResource } from "./booking-resource"

// One booked time slot of one resource (BUILD_PLAN §9.3, TASKS P3-01).
// Times are UTC. A booking starts as a `pending` hold while the customer
// checks out (hold_expires_at, P3-03/P3-06), becomes `confirmed` when the
// order is placed (P3-07, which also links it to the order, P3-02), or
// `expired` when the hold runs out (P3-09). One booking takes one place of
// the resource's capacity.
export const Booking = model
  .define("booking", {
    id: model.id({ prefix: "book" }).primaryKey(),
    starts_at: model.dateTime(),
    ends_at: model.dateTime(),
    status: model
      .enum(["pending", "confirmed", "cancelled", "expired", "completed", "no_show"])
      .default("pending"),
    // Only for `pending` holds: after this moment the hold no longer blocks
    // the slot, even before the release job marks it `expired`.
    hold_expires_at: model.dateTime().nullable(),
    // IDs from other modules, stored as plain text (no foreign keys into
    // core tables). Walk-in bookings (P3-11) may have no customer or cart.
    customer_id: model.text().nullable(),
    cart_id: model.text().nullable(),
    line_item_id: model.text().nullable(),
    notes: model.text().nullable(),
    // A walk-in's name and phone, when the person has no customer account
    // (P3-11 follow-up); online bookings use the order's contact.
    walk_in_name: model.text().nullable(),
    walk_in_phone: model.text().nullable(),
    // Where the visit is, for a service done at the customer's place (kind
    // B, TASKS P3-20): the address as the customer wrote it. What needs doing
    // is in `notes`.
    address: model.text().nullable(),
    // A trip's drop-off address (kind C, TASKS P3-21); its pickup is
    // `address`.
    dropoff_address: model.text().nullable(),
    // Places this booking takes of the resource's capacity: seats on a
    // scheduled departure (kind D, TASKS P3-23); 1 for everything else.
    seats: model.number().default(1),
    // When the 24-hour reminder was sent (P3-09; not in the plan's field
    // list, TASKS F-046). Null = not sent yet.
    reminder_sent_at: model.dateTime().nullable(),
    // The weekly series this booking belongs to (TASKS P3-29): the same
    // calendar and local time, booked together. Null = a single booking.
    series_id: model.text().nullable(),
    // The event package this booking is a piece of (TASKS P3-30): its
    // pieces are booked, paid and cancelled together.
    package_id: model.text().nullable(),
    // The booking's price after staff changed a rental's dates or a trip's
    // hours (owner, 2026-11-23: refund the difference); null = its order line.
    price: model.bigNumber().nullable(),
    resource: model.belongsTo(() => BookingResource, {
      mappedBy: "bookings",
    }),
  })
  .indexes([
    // Overlap checks read a resource's bookings around a time (P3-03).
    {
      name: "IDX_booking_resource_starts_at",
      on: ["resource_id", "starts_at"],
    },
    // Holds are found again by cart at checkout (P3-05, P3-07).
    {
      name: "IDX_booking_cart_id",
      on: ["cart_id"],
    },
    // Looked up by customer (their bookings, cancel, quotes), by series
    // (cancel the rest of a weekly series) and by package (cancel or move an
    // event package): each filtered the whole table (audit A6, F-125).
    {
      name: "IDX_booking_customer_id",
      on: ["customer_id"],
    },
    {
      name: "IDX_booking_series_id",
      on: ["series_id"],
    },
    {
      name: "IDX_booking_package_id",
      on: ["package_id"],
    },
    // The jobs that run every minute or 15 minutes read these (F-174): the
    // hold release (`pending` and `hold_expires_at` past), the 24 h reminder
    // (`confirmed`, not yet reminded, `starts_at` in the next day) and the
    // review requests (`ends_at`). Partial, so they stay small.
    {
      name: "IDX_booking_pending_hold_expires_at",
      on: ["hold_expires_at"],
      where: "status = 'pending' AND deleted_at IS NULL",
    },
    {
      name: "IDX_booking_reminder_due",
      on: ["starts_at"],
      where: "status = 'confirmed' AND reminder_sent_at IS NULL AND deleted_at IS NULL",
    },
    {
      name: "IDX_booking_ends_at",
      on: ["ends_at"],
      where: "deleted_at IS NULL",
    },
  ])
  .checks([
    {
      name: "booking_seats_positive",
      expression: (columns) => `${columns.seats} >= 1`,
    },
    {
      name: "booking_ends_after_start",
      expression: (columns) => `${columns.ends_at} > ${columns.starts_at}`,
    },
  ])
