// Where PayWay sends the shopper back (F-211, Reseller audit B, RB1). The
// provider's `storefront_url` is one host, but a Reseller shop is served on
// each seller's own domain and the cart cookie is host-only, so a shopper
// returning to another host lost sight of their cart. The storefront may now
// send `data.storefront_origin` when it starts the payment; it is used only
// when its host is listed in PAYWAY_RETURN_HOSTS (a browser-supplied URL must
// never choose where PayWay redirects). Unset or not listed: `storefront_url`,
// as before.
//
// PAYWAY_RETURN_HOSTS: comma-separated hosts, `host` or `host:port`, or
// `*.example.com` for every subdomain (not the bare domain). ABA also has to
// whitelist each host on the merchant profile.

/** The listed hosts, lower case; empty when the variable is unset. */
export function returnHosts(raw: string | undefined | null): string[] {
  return (raw ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean)
}

const matches = (host: string, pattern: string) =>
  pattern.startsWith("*.")
    ? host.length > pattern.length - 1 && host.endsWith(pattern.slice(1))
    : host === pattern

/**
 * The origin to return to: `candidate` (a URL or origin the storefront sent)
 * when it is https (http only for localhost names) and its host is listed;
 * otherwise `fallback` (`storefront_url`), without a trailing slash.
 */
export function chooseReturnOrigin(
  candidate: unknown,
  allowed: string[],
  fallback: string
): string {
  const base = fallback.replace(/\/+$/, "")
  if (typeof candidate !== "string" || !candidate || !allowed.length) {
    return base
  }
  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return base
  }
  const local = url.hostname === "localhost" || url.hostname.endsWith(".localhost")
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    return base
  }
  if (url.username || url.password) {
    return base
  }
  const host = url.host.toLowerCase()
  return allowed.some((pattern) => matches(host, pattern)) ? url.origin : base
}
