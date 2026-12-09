"use server"

import { sdk } from "@lib/config"
import medusaError from "@lib/util/medusa-error"
import { getAuthHeaders } from "./cookies"
import { orderAccessHeaders } from "./order-access"
import { HttpTypes } from "@medusajs/types"

export const retrieveOrder = async (id: string) => {
  // The backend answers only the owner or the browser that placed the order
  // (signed proof from order-access.ts); anyone else gets 404.
  const headers = {
    ...(await getAuthHeaders()),
    ...(await orderAccessHeaders(id)),
  }

  // Read fresh (TASKS F-052): staff capture and refund in the admin, and
  // nothing revalidates a cached order, so a cached copy showed e.g.
  // "Authorized" after a refund. Order pages are per customer and rare.
  return sdk.client
    .fetch<HttpTypes.StoreOrderResponse>(`/store/orders/${id}`, {
      method: "GET",
      query: {
        fields:
          "+customer_id,*payment_collections.payments,*items,*items.metadata,*items.variant,*items.product",
      },
      headers,
      cache: "no-store",
    })
    .then(({ order }) => order)
    .catch((err) => medusaError(err))
}

// Deep link to the shop's Telegram bot for order updates (TASKS P1-17), or null
// when the bot is not set up (the backend answers 404) or anything fails.
export const retrieveOrderTelegramLink = async (
  id: string
): Promise<string | null> => {
  return sdk.client
    .fetch<{ url: string }>(`/store/orders/${id}/telegram-link`, {
      method: "GET",
      headers: { ...(await getAuthHeaders()), ...(await orderAccessHeaders(id)) },
      cache: "no-store",
    })
    .then(({ url }) => url)
    .catch(() => null)
}

export const listOrders = async (
  limit: number = 10,
  offset: number = 0,
  filters?: Record<string, unknown>
) => {
  const headers = {
    ...(await getAuthHeaders()),
  }

  // Fresh, like retrieveOrder (F-052).
  return sdk.client
    .fetch<HttpTypes.StoreOrderListResponse>(`/store/orders`, {
      method: "GET",
      query: {
        limit,
        offset,
        order: "-created_at",
        fields: "*items,+items.metadata,*items.variant,*items.product",
        ...filters,
      },
      headers,
      cache: "no-store",
    })
    .then(({ orders }) => orders)
    .catch((err) => medusaError(err))
}

export type VendorShipment = {
  vendor: { name: string; handle: string } | null
  fulfillments: {
    id: string
    created_at: string
    shipped_at: string | null
    delivered_at: string | null
    labels: { tracking_number: string; tracking_url: string | null }[]
  }[]
}

// Each vendor's shipments and tracking for the signed-in customer's own order
// (GET /store/customers/me/orders/:id/shipments). [] for a guest, someone
// else's order, or any error.
export const retrieveOrderShipments = async (
  id: string
): Promise<VendorShipment[]> => {
  const headers = await getAuthHeaders()
  if (!("authorization" in headers)) {
    return []
  }
  return sdk.client
    .fetch<{ shipments: VendorShipment[] }>(
      `/store/customers/me/orders/${encodeURIComponent(id)}/shipments`,
      { method: "GET", headers, cache: "no-store" }
    )
    .then(({ shipments }) => shipments)
    .catch(() => [])
}
