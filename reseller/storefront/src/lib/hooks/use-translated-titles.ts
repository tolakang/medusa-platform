"use client"

import { useEffect, useState } from "react"

import { sdk } from "@lib/config"

const LOCALE_COOKIE = "_medusa_locale"

const readLocale = (): string | null => {
  if (typeof document === "undefined") {
    return null
  }
  const match = document.cookie.match(new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`))
  return match ? decodeURIComponent(match[1]) : null
}

/**
 * The product search index holds each product's original title only (the
 * postgres search provider has no query-time locales), so search hits stay in
 * English. When the shopper picked a language, this asks the Store API for
 * the same products' titles in that language (x-medusa-locale, Translation
 * Module) and returns them by product id. Untranslated products keep their
 * original title; on any error the hits show as they came.
 */
export default function useTranslatedTitles(ids: string[]): Record<string, string> {
  const key = ids.join(",")
  // Titles are kept with the ids they were fetched for, so hits that changed
  // since show their original titles until the new ones arrive.
  const [fetched, setFetched] = useState<{ key: string; titles: Record<string, string> }>({
    key: "",
    titles: {},
  })

  useEffect(() => {
    const locale = readLocale()
    if (!locale || !ids.length) {
      return
    }

    let cancelled = false
    sdk.store.product
      .list(
        { id: ids, fields: "id,title", limit: ids.length },
        { "x-medusa-locale": locale }
      )
      .then(({ products }) => {
        if (cancelled) {
          return
        }
        setFetched({
          key,
          titles: Object.fromEntries(
            products
              .filter((p) => p.title)
              .map((p) => [p.id, p.title as string])
          ),
        })
      })
      .catch(() => {
        // Keep the hits' own titles.
      })

    return () => {
      cancelled = true
    }
    // `key` stands for `ids`, so a new array with the same ids doesn't refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return fetched.key === key ? fetched.titles : {}
}
