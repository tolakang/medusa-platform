import { z } from "@medusajs/framework/zod"

export const MIN_PASSWORD_LENGTH = 8
// Upper bound so a huge body can't make the server hash megabytes (audit
// ecommerce/AUDIT-2026-12-04.md #3, TASKS P1-27).
export const MAX_PASSWORD_LENGTH = 128

export const PostCustomerPassword = z.object({
  current_password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
  new_password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
})
export type PostCustomerPasswordType = z.infer<typeof PostCustomerPassword>
