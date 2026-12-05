import { sdk } from "@lib/config"
import { getCacheTag, removePendingAuth, setAuthToken } from "@lib/data/cookies"
import { transferCart } from "@lib/data/customer"
import { getBaseURL } from "@lib/util/env"
import { GOOGLE_RETURN_COOKIE, GOOGLE_STATE_COOKIE } from "@lib/util/google-auth"
import { revalidateTag } from "next/cache"
import { timingSafeEqual } from "crypto"
import { NextRequest, NextResponse } from "next/server"

type GoogleClaims = {
  actor_id?: string
  user_metadata?: { email?: string; given_name?: string; family_name?: string }
}

// The token's claims, read without verifying: the backend verifies the token
// on every use, and these values only fill the new customer's details.
function readClaims(token: string): GoogleClaims {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"))
  } catch {
    return {}
  }
}

// Google sends the customer here (TASKS P1-20). The backend checks the code
// and state (`GET /auth/customer/google/callback`) and returns a token. A
// first sign-in creates the customer, then refreshes the token so it carries
// the customer (`POST /auth/token/refresh`). An email that already has a
// password account is refused, never linked (owner, 2026-12-03): the
// store rejects creating a second account for the email.
export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  // The public storefront URL, not req.nextUrl.origin: behind Dokploy's proxy
  // that is the container's own address (https://0.0.0.0:8000).
  const origin = getBaseURL().replace(/\/+$/, "")
  const country = req.cookies.get(GOOGLE_RETURN_COOKIE)?.value
  const prefix = country && /^[a-z]{2}$/.test(country) ? `/${country}` : ""
  const done = (query = "") => {
    const response = NextResponse.redirect(`${origin}${prefix}/account${query}`)
    response.cookies.delete(GOOGLE_RETURN_COOKIE)
    response.cookies.delete(GOOGLE_STATE_COOKIE)
    return response
  }

  // The state must be the one this browser's own sign-in started (F-142).
  // Medusa keeps it only on the server, so without this check a link to the
  // callback of someone else's sign-in would sign this browser in as them.
  const given = searchParams.get("state") ?? ""
  const expected = req.cookies.get(GOOGLE_STATE_COOKIE)?.value ?? ""
  const same =
    !!given &&
    given.length === expected.length &&
    timingSafeEqual(new Uint8Array(Buffer.from(given)), new Uint8Array(Buffer.from(expected)))
  if (!same) {
    return done("?google_error=failed")
  }

  let token: string
  try {
    token = (
      await sdk.client.fetch<{ token: string }>("/auth/customer/google/callback", {
        method: "GET",
        query: Object.fromEntries(searchParams.entries()),
        cache: "no-store",
      })
    ).token
  } catch {
    return done("?google_error=failed")
  }

  const claims = readClaims(token)
  if (!claims.actor_id) {
    const email = claims.user_metadata?.email
    if (!email) {
      return done("?google_error=failed")
    }
    const authorization = `Bearer ${token}`
    try {
      await sdk.store.customer.create(
        {
          email,
          first_name: claims.user_metadata?.given_name,
          last_name: claims.user_metadata?.family_name,
        },
        {},
        { authorization }
      )
    } catch (error) {
      const message = String((error as Error)?.message ?? "")
      if (/blocked/i.test(message)) return done("?google_error=blocked")
      return done(
        /already (exists|has an account)/i.test(message) ? "?google_error=exists" : "?google_error=failed"
      )
    }
    try {
      token = (
        await sdk.client.fetch<{ token: string }>("/auth/token/refresh", {
          method: "POST",
          headers: { authorization },
        })
      ).token
    } catch {
      return done("?google_error=failed")
    }
  }

  // A blocked customer's token is refused by every account route (403,
  // TASKS P1-24): say so instead of looking signed out.
  const blocked = await sdk.client
    .fetch("/store/customers/me", { headers: { authorization: `Bearer ${token}` }, cache: "no-store" })
    .then(() => false)
    .catch((error) => /blocked/i.test(String((error as Error)?.message ?? "")))
  if (blocked) {
    return done("?google_error=blocked")
  }

  await setAuthToken(token)
  await removePendingAuth()
  revalidateTag(await getCacheTag("customers"), { expire: 0 })
  try {
    await transferCart()
  } catch {
    // The cart stays as it is; the customer is signed in.
  }
  return done()
}
