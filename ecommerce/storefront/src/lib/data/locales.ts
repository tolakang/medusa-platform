"use server"

import { sdk } from "@lib/config"
import { getCacheOptions } from "./cookies"

export type Locale = {
  code: string
  name: string
}

/**
 * Fetches available locales from the backend.
 * Returns null if the endpoint returns 404 (locales not configured).
 */
export const listLocales = async (): Promise<Locale[] | null> => {
  // Ask only when STOREFRONT_LOCALES=true (server-side; TASKS F-051). Since
  // Medusa 2.22.7 the Translation Module is always on; set it once the store
  // lists its languages (English and Khmer: add-khmer-locale, F-111). null hides the
  // language selector, as the starter does on a 404.
  if (process.env.STOREFRONT_LOCALES !== "true") {
    return null
  }
  const next = {
    ...(await getCacheOptions("locales")),
  }

  return sdk.client
    .fetch<{ locales: Locale[] }>(`/store/locales`, {
      method: "GET",
      next,
      cache: "force-cache",
    })
    .then(({ locales }) => locales)
    .catch(() => null)
}
