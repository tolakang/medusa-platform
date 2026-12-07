"use server"

import { sdk } from "@/lib/config"
import {
  getAuthHeaders,
  getCacheOptions,
  getCacheTag,
  getCartId,
  removeCartId,
} from "@/lib/data/cookies"
import {
  QuoteFilterParams,
  StoreCreateQuoteMessage,
  StoreQuotePreviewResponse,
  StoreQuoteResponse,
  StoreQuotesResponse,
} from "@/types"
import { track } from "@vercel/analytics/server"
import { revalidateTag } from "next/cache"

// Polish 2026-11-25: an optional note is sent as the quote's first message
// (POST /store/quotes/:id/messages, the route the quote page already uses).
// The quote stands even if the note fails; the buyer can write it again on
// the quote page.
export const createQuote = async (note?: string) => {
  const headers = {
    ...(await getAuthHeaders()),
  }

  const cartId = await getCartId()

  return sdk.client
    .fetch<StoreQuoteResponse>(`/store/quotes`, {
      method: "POST",
      body: { cart_id: cartId },
      headers,
    })
    .then(async (quote) => {
      track("quote_created", {
        quote_id: quote.quote.id,
      })

      // The cart became the quote ("the cart will be converted to a quote"):
      // forget it, as a placed order does, so the header no longer shows its
      // items and the buyer can't also check the same goods out and get them
      // twice. Accepting the quote makes the order.
      await removeCartId()
      revalidateTag(await getCacheTag("carts"), { expire: 0 })

      const text = note?.trim()
      if (text) {
        try {
          await createQuoteMessage(quote.quote.id, { text })
        } catch {
          // See above: the note is optional.
        }
      }

      return quote
    })
}

export const fetchQuotes = async (query?: QuoteFilterParams) => {
  const headers = {
    ...(await getAuthHeaders()),
  }

  const next = {
    ...(await getCacheOptions("quotes")),
  }

  return sdk.client.fetch<StoreQuotesResponse>(
    `/store/quotes?order=-created_at`,
    {
      method: "GET",
      query,
      headers,
      next,
    }
  )
}

export const fetchQuote = async (id: string, query?: QuoteFilterParams) => {
  const headers = {
    ...(await getAuthHeaders()),
  }

  const next = {
    ...(await getCacheOptions(["quote", id].join("-"))),
  }

  return sdk.client.fetch<StoreQuoteResponse>(`/store/quotes/${id}`, {
    method: "GET",
    query,
    headers,
    next,
  })
}

export const fetchQuotePreview = async (
  id: string,
  query?: QuoteFilterParams
) => {
  const headers = {
    ...(await getAuthHeaders()),
  }

  const next = {
    ...(await getCacheOptions(["quotePreview", id].join("-"))),
  }

  return sdk.client.fetch<StoreQuotePreviewResponse>(
    `/store/quotes/${id}/preview`,
    {
      method: "GET",
      query,
      headers,
      next,
    }
  )
}

// The three actions answer `{ error }` instead of throwing: production builds
// hide a thrown server-action message, and the reason a quote can't be
// accepted (spending limit, credit limit, company status) is what the buyer
// needs to read (TASKS F-241).
type QuoteActionResult = { quote?: StoreQuoteResponse["quote"]; error?: string }

const quoteTags = async (id: string) =>
  Promise.all([
    getCacheTag("quotes"),
    getCacheTag(["quote", id].join("-")),
    getCacheTag(["quotePreview", id].join("-")),
  ])

const runQuoteAction = async (
  id: string,
  path: string,
  body: object,
  fallback: string,
  onDone?: (res: StoreQuoteResponse) => void
): Promise<QuoteActionResult> => {
  const headers = {
    ...(await getAuthHeaders()),
  }

  try {
    const res = await sdk.client.fetch<StoreQuoteResponse>(
      `/store/quotes/${id}/${path}`,
      { method: "POST", body, headers }
    )
    onDone?.(res)
    return { quote: res.quote }
  } catch (e) {
    return { error: (e as Error)?.message || fallback }
  } finally {
    const tags = await quoteTags(id)
    tags.forEach((tag) => revalidateTag(tag, { expire: 0 }))
  }
}

export const acceptQuote = async (id: string): Promise<QuoteActionResult> =>
  runQuoteAction(id, "accept", {}, "Couldn't accept the quote.", (res) => {
    track("quote_accepted", { quote_id: res.quote.id })
  })

export const rejectQuote = async (id: string): Promise<QuoteActionResult> =>
  runQuoteAction(id, "reject", {}, "Couldn't reject the quote.")

export const createQuoteMessage = async (
  id: string,
  body: StoreCreateQuoteMessage
): Promise<QuoteActionResult> =>
  runQuoteAction(id, "messages", body, "Couldn't send the message.", (res) => {
    track("quote_message_created", { quote_id: res.quote.id })
  })
