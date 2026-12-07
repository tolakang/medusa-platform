// Attributes of the sign-in cookie `_medusa_jwt` (TASKS F-240).
//
// `sameSite: "lax"` rather than `"strict"`: the buyer returns from a
// redirect-based payment (ABA PayWay's continue_success_url) or from a link
// in another site by a cross-site top-level navigation. A "strict" cookie is
// withheld on that navigation, so the storefront saw a signed-out visitor and
// the sign-in gate (middleware.ts) sent a buyer who had just paid to the
// sign-in page. "lax" is sent on top-level GET navigations and still blocks
// cross-site subrequests and form posts. Same as the Ecommerce storefront.
export const AUTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 7

export const authCookieOptions = (nodeEnv: string | undefined) => ({
  maxAge: AUTH_COOKIE_MAX_AGE,
  httpOnly: true,
  sameSite: "lax" as const,
  secure: nodeEnv === "production",
})
