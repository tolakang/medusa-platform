// This app's email templates for the shared Resend provider (./index.ts): the
// core's order and account emails (BUILD_PLAN.md §4.2) and the seller's
// payout-details notice (F-218).
import { renderCoreEmail } from "@medusa-platform/medusa-core/lib/resend/emails"
import {
  payoutAccountChangedEmail,
  SELLER_PAYOUT_ACCOUNT_CHANGED_TEMPLATE,
  type PayoutAccountChange,
} from "../../lib/seller-payout-account"

export function renderEmail(
  template: string | null | undefined,
  data: Record<string, unknown> | null | undefined
) {
  if (template === SELLER_PAYOUT_ACCOUNT_CHANGED_TEMPLATE && (data as PayoutAccountChange | null)?.shop) {
    return payoutAccountChangedEmail(data as PayoutAccountChange)
  }
  return renderCoreEmail(template, data)
}
