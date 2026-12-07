import FilePlus from "@/modules/common/icons/file-plus"
import { CreditCard } from "@medusajs/icons"
import React from "react"

/* Map of payment provider_id to their title and icon. Wholesale takes two
   payments only (BUILD_PLAN.md §9.4, D9): net terms by invoice (the system
   provider) and ABA PayWay. The starter's Stripe, PayPal, Adyen and Medusa
   Payments code was removed (TASKS F-245). */
export const paymentInfoMap: Record<
  string,
  { title: string; icon: React.JSX.Element }
> = {
  pp_system_default: {
    title: "Pay by invoice",
    icon: <FilePlus />,
  },
  // ABA PayWay (TASKS P4-12): prepaid companies pay with ABA Pay, KHQR or a
  // card on PayWay's own page.
  pp_payway_payway: {
    title: "ABA PayWay (ABA Pay, KHQR, cards)",
    icon: <CreditCard />,
  },
}

export const getPaymentInfo = (providerId?: string) => {
  if (!providerId) {
    return undefined
  }

  return paymentInfoMap[providerId]
}

export const isManual = (providerId?: string) => {
  return providerId?.startsWith("pp_system_default")
}

export const currencySymbolMap: Record<string, string> = {
  usd: "$",
  eur: "€",
  gbp: "£",
  cad: "C$",
  aud: "A$",
  jpy: "¥",
  cny: "¥",
  chf: "CHF",
  hkd: "HK$",
  nzd: "NZ$",
  sek: "kr",
  krw: "₩",
  sgd: "S$",
  nok: "kr",
  mxn: "$",
  inr: "₹",
  rub: "₽",
  zar: "R",
  try: "₺",
  brl: "R$",
  twd: "NT$",
  dkk: "kr",
  pln: "zł",
  thb: "฿",
  idr: "Rp",
  huf: "Ft",
  czk: "Kč",
  ils: "₪",
  clp: "$",
  php: "₱",
  aed: "د.إ",
  cop: "$",
  sar: "﷼",
  myr: "RM",
  ron: "lei",
  vnd: "₫",
  egp: "£",
  pkr: "₨",
  ngn: "₦",
  bdt: "৳",
  uah: "₴",
  kes: "KSh",
  ars: "$",
  qar: "﷼",
  kwd: "د.ك",
  omr: "﷼",
  bhd: "ب.د",
  lkr: "₨",
  mmk: "K",
  uzs: "лв",
}

export const PAYWAY_PROVIDER_ID = "pp_payway_payway"
export const isPayway = (providerId?: string) => providerId === PAYWAY_PROVIDER_ID

/**
 * The payment methods a company may use (TASKS P4-12, backend
 * src/utils/payment-terms-provider.ts): with PayWay on offer, prepaid
 * companies pay with PayWay and companies on net terms by invoice. Without
 * PayWay, everything on offer.
 */
export const paymentMethodsForTerms = <T extends { id: string }>(
  methods: T[],
  paymentTerms?: string | null
): T[] => {
  if (!methods.some((method) => isPayway(method.id))) {
    return methods
  }
  const prepaid = !paymentTerms || paymentTerms === "prepaid"
  return methods.filter((method) =>
    prepaid ? isPayway(method.id) : method.id === "pp_system_default"
  )
}
