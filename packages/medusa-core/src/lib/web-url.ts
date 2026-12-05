// A link a person types into a profile (a shop logo, a photo, a tracking
// link) that other people's pages or the admin later show. zod's `.url()`
// accepts any scheme that `new URL()` parses, including `javascript:` and
// `data:`, so those fields also need `.refine(isWebUrl, WEB_URL_MESSAGE)`.
export const WEB_URL_MESSAGE = "Use a web address that starts with http:// or https://."

export function isWebUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value)
    return protocol === "http:" || protocol === "https:"
  } catch {
    return false
  }
}
