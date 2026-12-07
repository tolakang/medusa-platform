// TASKS P5-08: display helpers (pure, tested in __tests__/format.test.ts).

export function money(amount: number | string | null | undefined, currency: string): string {
  const value = Number(amount ?? 0)
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(value)
  } catch {
    return `${value.toFixed(2)} ${currency.toUpperCase()}`
  }
}

export function day(value: string | Date | null | undefined): string {
  if (!value) {
    return ""
  }
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10)
}

/** 1-based page from a query value; anything else is page 1. */
export function pageFrom(raw: string | string[] | undefined): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw)
  return Number.isInteger(n) && n >= 1 ? n : 1
}

/** Which IDs to add and remove, from the current selection and the form's. */
export function selectionChange(current: string[], wanted: string[]) {
  const now = new Set(current)
  const next = new Set(wanted)
  return {
    add: [...next].filter((id) => !now.has(id)),
    remove: [...now].filter((id) => !next.has(id)),
  }
}

export const COMMISSION_STATUSES = ["pending", "approved", "paid", "cancelled"] as const
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number]

export function commissionStatus(raw: string | string[] | undefined): CommissionStatus | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw
  return COMMISSION_STATUSES.find((s) => s === value)
}

const COMMISSION_LABELS: Record<string, string> = {
  pending: "Waiting",
  approved: "Due",
  paid: "Paid",
  cancelled: "Cancelled",
}

const ORDER_LABELS: Record<string, string> = {
  pending: "Placed",
  completed: "Completed",
  canceled: "Cancelled",
  archived: "Archived",
  requires_action: "Needs action",
  draft: "Draft",
}

/** A plain-words label for a Medusa order status (design critique 2026-11-23). */
export function orderStatusLabel(status: string): string {
  return ORDER_LABELS[status] ?? status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())
}

export type SaleLike = {
  status: string
  total: number
  paid_total?: number
  refunded_total?: number
}

/**
 * A sale's status in plain words (role test 2026-11-25): a refunded order
 * showed "Placed" with a $0.00 total, since Medusa's order total goes down
 * with refunds.
 */
export function saleStatusLabel(order: SaleLike): string {
  const paid = Number(order.paid_total ?? 0)
  const refunded = Number(order.refunded_total ?? 0)
  if (refunded > 0 && paid > 0) {
    return refunded >= paid ? "Refunded" : "Partly refunded"
  }
  return orderStatusLabel(order.status)
}

/** What the customer paid (before refunds); the order total if nothing was captured. */
export function saleAmount(order: SaleLike): number {
  const paid = Number(order.paid_total ?? 0)
  return paid > 0 ? paid : Number(order.total ?? 0)
}

/** No commission row: the order came in while the shop wasn't active. */
export const NO_COMMISSION_LABEL = "None (your shop wasn't active then)"

/**
 * The seller's shop address to share. With a domain: https://<domain>. Without
 * one (SELLER_RESOLVE_MODE=path on the shop): the shop's own link
 * <STOREFRONT_URL>/api/seller/<handle>, which opens the shop as this seller
 * (F-221). Null when there is neither a domain nor a usable STOREFRONT_URL.
 */
export function shopUrl(
  domain: string | null | undefined,
  handle?: string | null,
  storefrontUrl?: string | null
): string | null {
  if (domain) {
    return `https://${domain}`
  }
  if (!handle || !storefrontUrl?.trim()) {
    return null
  }
  try {
    const base = new URL(storefrontUrl.trim())
    if (base.protocol !== "https:" && base.protocol !== "http:") {
      return null
    }
    return `${base.origin}/api/seller/${encodeURIComponent(handle)}`
  } catch {
    return null
  }
}

/** A plain-words label for a commission status. */
export function commissionLabel(status: string): string {
  return COMMISSION_LABELS[status] ?? orderStatusLabel(status)
}

// The backend's phone rule (medusa-core lib/phone, as booking's provider
// portal): an optional leading +, then digits, spaces, hyphens or
// parentheses, 8 to 15 digits. Empty means no phone. Clients don't depend
// on medusa-core (plan §4), so the rule is kept in step here.
export const PHONE_MESSAGE =
  "Enter a phone number with digits only, for example 012 345 678 or +855 12 345 678."

export function isValidPhone(value: string): boolean {
  if (!value) return true
  if (!/^\+?[0-9 ()-]+$/.test(value)) return false
  const digits = value.replace(/\D/g, "").length
  return digits >= 8 && digits <= 15
}

// A server action's answer to a failed backend call: a backend that can't be
// reached keeps the form and its typed values (browser test 2026-11-26).
export const OFFLINE_MESSAGE = "The shop server can't be reached. Try again."

export function actionError(result: { status: number; message: string }): string {
  return result.status === 502 ? OFFLINE_MESSAGE : result.message
}
