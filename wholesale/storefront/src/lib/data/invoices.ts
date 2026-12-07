"use server"

import { sdk } from "@/lib/config"
import { getAuthHeaders } from "@/lib/data/cookies"

// One invoice per order (wholesale backend, TASKS P4-06). A company admin
// sees the whole company's invoices, other buyers their own orders'.
export type StoreInvoice = {
  id: string
  number: string
  order_id: string
  order_display_id: number | null
  company_name: string | null
  payment_terms: string | null
  issued_at: string
  due_at: string | null
  currency_code: string | null
  total: number
  cancelled?: boolean
  amount_due: number
}

// `error` is set when the list couldn't be read: an empty list and a failed
// read are different things for a company admin chasing an invoice
// (TASKS F-241).
export const listInvoices = async (): Promise<{
  invoices: StoreInvoice[]
  error?: string
}> => {
  const headers = { ...(await getAuthHeaders()) }

  return sdk.client
    .fetch<{ invoices: StoreInvoice[] }>(`/store/invoices`, {
      method: "GET",
      headers,
      cache: "no-store",
    })
    .then(({ invoices }) => ({ invoices }))
    .catch(() => ({
      invoices: [] as StoreInvoice[],
      error: "We couldn't load your invoices. Reload the page to try again.",
    }))
}
