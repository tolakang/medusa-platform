import { headers as nextHeaders } from "next/headers"
import { getBaseURL } from "@lib/util/env"

// The origin the shopper is on (F-220): a seller's own domain in domain mode,
// the shop's host in path mode. The Host header, which the proxy passes
// through; never x-forwarded-host, which a client could set (as
// lib/data/seller.ts). Only a plain host name (letters, digits, dots, hyphens,
// an optional port) is used; anything else falls back to NEXT_PUBLIC_BASE_URL.
const HOST = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?(:\d{1,5})?$/i

export async function getShopOrigin(): Promise<string | null> {
  try {
    const headers = await nextHeaders()
    const host = headers.get("host")?.trim()
    if (!host || !HOST.test(host)) {
      return null
    }
    const forwarded = headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase()
    const proto =
      forwarded === "https" || forwarded === "http"
        ? forwarded
        : process.env.NODE_ENV === "production"
          ? "https"
          : "http"
    return `${proto}://${host.toLowerCase()}`
  } catch {
    // Outside a request (at build): no host.
    return null
  }
}

// For `metadataBase` (canonical, Open Graph and sitemap links of this host).
export async function getMetadataBase(): Promise<URL> {
  return new URL((await getShopOrigin()) ?? getBaseURL())
}
