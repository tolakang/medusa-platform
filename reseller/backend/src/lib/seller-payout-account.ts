import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils"
import { escapeHtml } from "@medusa-platform/medusa-core/lib/order-notification"
import { ACCOUNT_LOCKED_MESSAGE, startPasswordAttempt } from "@medusa-platform/medusa-core/api/auth-guards"
import { TELEGRAM_TEXT_TEMPLATE } from "@medusa-platform/medusa-core/lib/telegram/templates"

// Changing where a seller is paid (F-218, Reseller audit RA4; the shape of Marketplace's F-191). The portal asks
// for the password, but the backend is what must refuse: a stolen bearer
// token calls POST /sellers/me directly. So a change needs the account's
// current password (checked like the customer's change-password workflow:
// Auth Module `authenticate`, counted in the sign-in lockout), and the seller
// and the staff are told.

export const PAYOUT_PASSWORD_MESSAGE =
  "Enter your current password to change the payout account."
export const WRONG_PASSWORD_MESSAGE = "The current password is incorrect."
export const SELLER_PAYOUT_ACCOUNT_CHANGED_TEMPLATE = "seller-payout-account-changed"

export const sameAccount = (a?: string | null, b?: string | null) =>
  (a ?? "").trim() === (b ?? "").trim()

export type PayoutDetails = {
  payout_bank_name?: string | null
  payout_account_name?: string | null
  payout_account_number?: string | null
}
export const PAYOUT_FIELDS = ["payout_bank_name", "payout_account_name", "payout_account_number"] as const

/** True when a change sets any payout field to something other than what is stored. */
export const movesPayout = (changes: PayoutDetails, before: PayoutDetails) =>
  PAYOUT_FIELDS.some((key) => changes[key] !== undefined && !sameAccount(changes[key], before[key]))

/** "…1234": enough to recognise an account, not to use it. */
export const lastDigits = (account?: string | null) => {
  const text = (account ?? "").replace(/\s+/g, "")
  return text ? `…${text.slice(-4)}` : "none"
}

export async function assertSellerPassword(
  container: MedusaContainer,
  authIdentityId: string,
  password: string | undefined
) {
  if (!password) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, PAYOUT_PASSWORD_MESSAGE)
  }
  const auth = container.resolve(Modules.AUTH)
  const identity = await auth.retrieveAuthIdentity(authIdentityId, {
    relations: ["provider_identities"],
  })
  const login = identity.provider_identities?.find((p) => p.provider === "emailpass")
  if (!login) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This account signs in without a password.")
  }
  // Wrong guesses count towards the same lockout as sign-in.
  const attempt = startPasswordAttempt("seller", login.entity_id)
  if (attempt.lockedSeconds) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, ACCOUNT_LOCKED_MESSAGE(attempt.lockedSeconds))
  }
  let check: Awaited<ReturnType<typeof auth.authenticate>>
  try {
    check = await auth.authenticate("emailpass", {
      body: { email: login.entity_id, password },
    })
  } catch (e) {
    attempt.settle("error")
    throw e
  }
  if (!check.success || check.authIdentity?.id !== identity.id) {
    attempt.settle("wrong", { scope: container, path: "seller-payout-account" })
    throw new MedusaError(MedusaError.Types.INVALID_DATA, WRONG_PASSWORD_MESSAGE)
  }
  attempt.settle("success")
}

export type PayoutAccountChange = { shop: string; old_account: string; new_account: string }

export function payoutAccountChangedEmail(data: PayoutAccountChange) {
  const subject = "The payout details of your shop were changed"
  const html = `<!doctype html>
<html><body style="font-family:Arial,sans-serif;color:#111">
<h2>${escapeHtml(subject)}</h2>
<p>The payout account of ${escapeHtml(data.shop)} changed from ${escapeHtml(data.old_account)} to ${escapeHtml(data.new_account)}.</p>
<p>If this was not you, contact the shop now and reset your password.</p>
</body></html>`
  return { subject, html }
}

/**
 * Emails the seller and tells the staff on Telegram. Failures are logged: the
 * change itself stands.
 */
export async function announcePayoutChange(
  container: MedusaContainer,
  seller: { id: string; name: string; email: string },
  before: PayoutDetails,
  after: PayoutDetails
) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const notifications = container.resolve(Modules.NOTIFICATION)
  const data: PayoutAccountChange = {
    shop: seller.name,
    old_account: lastDigits(before.payout_account_number),
    new_account: lastDigits(after.payout_account_number),
  }
  try {
    await notifications.createNotifications({
      to: seller.email,
      channel: "email",
      template: SELLER_PAYOUT_ACCOUNT_CHANGED_TEMPLATE,
      data,
      idempotency_key: `seller_payout_account_${seller.id}_${Date.now()}`,
    })
  } catch (error) {
    logger.warn(`Payout details email to ${seller.email} not sent: ${(error as Error).message}`)
  }
  try {
    await notifications.createNotifications({
      to: "staff",
      channel: "telegram",
      template: TELEGRAM_TEXT_TEMPLATE,
      data: {
        text: `Seller ${seller.name} changed its payout details (${data.old_account} to ${data.new_account}). Check them before the next payout.`,
      },
    })
  } catch (error) {
    logger.warn(`Payout details staff alert not sent: ${(error as Error).message}`)
  }
}
