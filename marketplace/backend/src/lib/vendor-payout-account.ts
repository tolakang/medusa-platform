import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils"
import { escapeHtml } from "@medusa-platform/medusa-core/lib/order-notification"
import { ACCOUNT_LOCKED_MESSAGE, startPasswordAttempt } from "@medusa-platform/medusa-core/api/auth-guards"
import { TELEGRAM_TEXT_TEMPLATE } from "@medusa-platform/medusa-core/lib/telegram/templates"

// Changing where a vendor is paid (F-191, audit MA2/MB2b). The portal asks
// for the password, but the backend is what must refuse: a stolen bearer
// token calls POST /vendors/me directly. So a change needs the account's
// current password (checked like the customer's change-password workflow:
// Auth Module `authenticate`, counted in the sign-in lockout), and the shop's
// team and the staff are told.

export const PAYOUT_PASSWORD_MESSAGE =
  "Enter your current password to change the payout account."
export const WRONG_PASSWORD_MESSAGE = "The current password is incorrect."
export const VENDOR_PAYOUT_ACCOUNT_CHANGED_TEMPLATE = "vendor-payout-account-changed"

export const sameAccount = (a?: string | null, b?: string | null) =>
  (a ?? "").trim() === (b ?? "").trim()

/** "…1234": enough to recognise an account, not to use it. */
export const lastDigits = (account?: string | null) => {
  const text = (account ?? "").replace(/\s+/g, "")
  return text ? `…${text.slice(-4)}` : "none"
}

export async function assertVendorPassword(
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
  const attempt = startPasswordAttempt("vendor", login.entity_id)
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
    attempt.settle("wrong", { scope: container, path: "vendor-payout-account" })
    throw new MedusaError(MedusaError.Types.INVALID_DATA, WRONG_PASSWORD_MESSAGE)
  }
  attempt.settle("success")
}

export type PayoutAccountChange = { shop: string; old_account: string; new_account: string }

export function payoutAccountChangedEmail(data: PayoutAccountChange) {
  const subject = "The payout account of your shop was changed"
  const html = `<!doctype html>
<html><body style="font-family:Arial,sans-serif;color:#111">
<h2>${escapeHtml(subject)}</h2>
<p>The payout account of ${escapeHtml(data.shop)} changed from ${escapeHtml(data.old_account)} to ${escapeHtml(data.new_account)}.</p>
<p>If this was not you, contact the marketplace now and reset your password.</p>
</body></html>`
  return { subject, html }
}

/**
 * Emails the shop's sign-in addresses and its contact address, and tells the
 * staff on Telegram. Failures are logged: the change itself stands.
 */
export async function announcePayoutAccountChange(
  container: MedusaContainer,
  vendor: { id: string; name: string; email?: string | null; admins?: ({ email?: string | null } | null)[] | null },
  before: string | null,
  after: string | null
) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const notifications = container.resolve(Modules.NOTIFICATION)
  const data: PayoutAccountChange = {
    shop: vendor.name,
    old_account: lastDigits(before),
    new_account: lastDigits(after),
  }
  const stamp = Date.now()
  const recipients = [
    ...new Set(
      [vendor.email, ...(vendor.admins ?? []).map((a) => a?.email)].filter(Boolean) as string[]
    ),
  ]
  for (const to of recipients) {
    try {
      await notifications.createNotifications({
        to,
        channel: "email",
        template: VENDOR_PAYOUT_ACCOUNT_CHANGED_TEMPLATE,
        data,
        idempotency_key: `vendor_payout_account_${vendor.id}_${to}_${stamp}`,
      })
    } catch (error) {
      logger.warn(`Payout account email to ${to} not sent: ${(error as Error).message}`)
    }
  }
  try {
    await notifications.createNotifications({
      to: "staff",
      channel: "telegram",
      template: TELEGRAM_TEXT_TEMPLATE,
      data: {
        text: `Vendor ${vendor.name} changed its payout account (${data.old_account} to ${data.new_account}). Check it before the next payout.`,
      },
    })
  } catch (error) {
    logger.warn(`Payout account staff alert not sent: ${(error as Error).message}`)
  }
}
