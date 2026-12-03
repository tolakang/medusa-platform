import { getShopperIp } from "@/lib/data/shopper-ip"
import Medusa, { FetchArgs, FetchInput } from "@medusajs/js-sdk"

// Defaults to standard port for Medusa server
let MEDUSA_BACKEND_URL = "http://localhost:9000"

if (process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL) {
  MEDUSA_BACKEND_URL = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL
}

// Server-side only: prefer the private runtime URL (e.g. the Dokploy internal
// hostname) when set. The browser bundle keeps the public URL
// (BUILD_PLAN.md §7.2, starter change 6).
if (typeof window === "undefined" && process.env.MEDUSA_BACKEND_URL) {
  MEDUSA_BACKEND_URL = process.env.MEDUSA_BACKEND_URL
}

export const sdk = new Medusa({
  baseUrl: MEDUSA_BACKEND_URL,
  debug: process.env.NODE_ENV === "development",
  publishableKey: process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY,
})

const originalFetch = sdk.client.fetch.bind(sdk.client)

// Requests the backend limits per IP (customer auth) carry the shopper's IP
// and the shared SHOPPER_IP_SECRET (server-only env, same value on the
// backend; owner, 2026-12-03). Without it every buyer would count as this
// server. Only these paths: reading request headers makes a page dynamic.
// Same as the ecommerce storefront (TASKS P1-21).
const SHOPPER_IP_PATHS = ["/auth/"]

async function shopperIpHeaders(input: FetchInput): Promise<Record<string, string>> {
  const secret = process.env.SHOPPER_IP_SECRET?.trim()
  const path = typeof input === "string" ? input : ""
  if (typeof window !== "undefined" || !secret || !SHOPPER_IP_PATHS.some((p) => path.startsWith(p))) {
    return {}
  }
  const ip = await getShopperIp()
  return ip ? { "x-shopper-ip": ip, "x-shopper-ip-secret": secret } : {}
}

sdk.client.fetch = async <T>(input: FetchInput, init?: FetchArgs): Promise<T> => {
  const extra = await shopperIpHeaders(input)
  if (Object.keys(extra).length) {
    init = { ...init, headers: { ...extra, ...(init?.headers ?? {}) } }
  }
  return originalFetch(input, init)
}
