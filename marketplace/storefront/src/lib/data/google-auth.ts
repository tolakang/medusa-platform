"use server"

import { sdk } from "@lib/config"
import { cookies as nextCookies } from "next/headers"
import { GOOGLE_RETURN_COOKIE } from "@lib/util/google-auth"
import { redirect } from "next/navigation"

// Sign in with Google (TASKS P1-20; docs "Third-Party or Social Login in
// Storefront"). The Google redirect URI is fixed at
// <storefront>/api/auth/google/callback (no country prefix, so one URI fits
// every country); the country to return to is kept in a short cookie.
// `lax`, not `strict`: the callback is a top-level navigation from Google.

export async function startGoogleLogin(countryCode: string): Promise<void> {
  let location: string | undefined
  try {
    const result = await sdk.auth.login("customer", "google", {})
    if (typeof result === "object" && "location" in result) {
      location = result.location
    }
  } catch {
    location = undefined
  }
  if (!location) {
    redirect(`/${countryCode}/account?google_error=failed`)
  }
  const cookies = await nextCookies()
  cookies.set(GOOGLE_RETURN_COOKIE, countryCode, {
    maxAge: 60 * 10,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  })
  redirect(location)
}
