import { model } from "@medusajs/framework/utils"

// A blocked customer (TASKS P1-24). One row per block; unblocking soft-deletes
// it, so past blocks stay in the table. `email` is the customer's email
// (lowercase) when blocked, so a guest checkout with it is refused too.
// No link to the core customer table is needed: guards look blocks up by
// customer id or email.
export const CustomerBlock = model
  .define("customer_block", {
    id: model.id({ prefix: "cblock" }).primaryKey(),
    customer_id: model.text(),
    email: model.text().index(),
    reason: model.text().nullable(),
    blocked_until: model.dateTime().nullable(),
    blocked_by: model.text().nullable(),
  })
  .indexes([{ on: ["customer_id"], unique: true }])
