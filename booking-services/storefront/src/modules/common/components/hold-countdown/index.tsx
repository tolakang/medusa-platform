"use client"

import { listCartHolds } from "@lib/data/booking"
import { holdLeft } from "@lib/util/booking"
import { useEffect, useState } from "react"

// How long a booking line's time stays held (booking.hold_expires_at, from
// GET /store/booking/cart). Lines mounted together share one request; a
// later mount (another page, a new booking) asks again. A line added a moment
// ago must show its countdown, so a booking id the cached answer doesn't know
// asks again (F-180).
type Holds = Awaited<ReturnType<typeof listCartHolds>>
let holds: { at: number; request: Promise<Holds> } | null = null
const loadHolds = (bookingId: string) => {
  const stale = !holds || Date.now() - holds.at > 5000
  if (stale) {
    const request = listCartHolds()
    holds = { at: Date.now(), request }
  }
  return holds!.request.then((answer) => {
    if (!stale && !(bookingId in answer.holds)) {
      holds = { at: Date.now(), request: listCartHolds() }
      return holds.request
    }
    return answer
  })
}

export default function HoldCountdown({ bookingId }: { bookingId?: string | null }) {
  const [expiresAt, setExpiresAt] = useState<string | null>(null)
  // The shop's clock minus this browser's, so the countdown follows the shop.
  const [offset, setOffset] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!bookingId) return
    let active = true
    loadHolds(bookingId).then((answer) => {
      if (!active) return
      setOffset(answer.serverNow - Date.now())
      setExpiresAt(answer.holds[bookingId] ?? null)
    })
    return () => {
      active = false
    }
  }, [bookingId])

  useEffect(() => {
    if (!expiresAt) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [expiresAt])

  if (!expiresAt) return null
  const left = holdLeft(expiresAt, now + offset)
  // role="status" announces the change to "ran out" without reading out every
  // second: the ticking time is hidden from assistive technology.
  return (
    <span className="block txt-small text-ui-fg-subtle" data-testid="booking-hold-countdown" role="status" aria-live="polite">
      {left ? (
        <>
          <span aria-hidden="true">Held for you for {left}</span>
          <span className="sr-only">Your time is held for you for a few more minutes.</span>
        </>
      ) : (
        "Hold ran out: book again to keep this time"
      )}
    </span>
  )
}
