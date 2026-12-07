import { NextRequest, NextResponse } from "next/server"
import { getBaseURL } from "@lib/util/env"
import { SELLER_COOKIE } from "@lib/util/seller-cookie"

// SELLER_RESOLVE_MODE=path (TASKS P5-07): a seller's link /api/seller/<handle>
// remembers the seller for this browser and opens the shop. Outside /api the
// country middleware would redirect first. The backend still checks the
// handle (an unknown or inactive one gives your own channel).
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ handle: string }> }
) {
  const { handle } = await params
  // The public storefront URL, not request.url: behind Dokploy's proxy that
  // is the container's own address (https://0.0.0.0:8000).
  const response = NextResponse.redirect(new URL("/", getBaseURL()), 307)
  if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(handle)) {
    // A cart belongs to the seller whose shop opened it: the order and its
    // commission follow the cart's channel, not this cookie (F-220). Another
    // seller's link starts a fresh cart; opening the same link again keeps it.
    if (request.cookies.get(SELLER_COOKIE)?.value !== handle) {
      response.cookies.set("_medusa_cart_id", "", { maxAge: 0, path: "/" })
    }
    response.cookies.set(SELLER_COOKIE, handle, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 60 * 60 * 24 * 30,
      path: "/",
    })
  }
  return response
}
