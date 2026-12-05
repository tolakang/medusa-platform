"use client"

import { hasCartCookie, placeOrder } from "@lib/data/cart"
import { Button, Heading, Text } from "@modules/common/components/ui"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import { useEffect, useRef, useState } from "react"

// Back from ABA PayWay (TASKS P1-03). Places the order: the backend asks
// PayWay whether this cart's payment went through and, if so, creates the
// order and we go to the confirmation page (placeOrder redirects). PayWay may
// take a few seconds to confirm, so this retries for about a minute. PayWay's
// callback also creates the order on the backend, so nothing is lost if the
// customer closes this page.
const ATTEMPTS = 20
const DELAY_MS = 3000

export default function PaywayReturn() {
  const [waiting, setWaiting] = useState(true)
  // This browser has no cart cookie: asking again can never succeed (F-145).
  const [noCart, setNoCart] = useState(false)
  const started = useRef(false)

  const tryPlaceOrder = async () => {
    setWaiting(true)
    // Paid in another browser or app, or the cookie is gone: the order is
    // still created by PayWay's callback, so say so at once instead of asking
    // for a minute.
    if (!(await hasCartCookie())) {
      setNoCart(true)
      setWaiting(false)
      return
    }
    setNoCart(false)
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        // Placed: placeOrder redirects to the confirmation page. Not paid
        // yet: Medusa answers with the cart (type "cart") and it comes back
        // here, so wait and ask again.
        const cart = await placeOrder()
        if (!cart) return
      } catch (err) {
        // A redirect is how Next.js navigates after the order is placed.
        if (err instanceof Error && err.message === "NEXT_REDIRECT") throw err
        // A server action's own error text is hidden in production, so none
        // is shown: the page below says what to do.
      }
      if (attempt < ATTEMPTS) {
        await new Promise((r) => setTimeout(r, DELAY_MS))
      }
    }
    setWaiting(false)
  }

  useEffect(() => {
    if (started.current) return
    started.current = true
    tryPlaceOrder()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="content-container py-24 flex flex-col gap-y-4 max-w-xl">
      <Heading level="h1" className="text-2xl">
        {waiting
          ? "Confirming your payment…"
          : noCart
            ? "We can't find your cart in this browser"
            : "We could not confirm your payment yet"}
      </Heading>
      {waiting ? (
        <Text className="text-ui-fg-subtle">
          Please keep this page open. We are checking your payment with ABA
          PayWay and will show your order in a moment.
        </Text>
      ) : (
        <>
          {noCart ? (
            <Text
              className="text-ui-fg-subtle"
              data-testid="payway-return-no-cart"
            >
              This can happen if you paid in another browser or app, or this
              browser cleared its cookies. If you paid, do not pay again: your
              order is created as soon as ABA PayWay confirms the payment, and
              we will send the confirmation by email or Telegram, or contact
              you. To pay, start again from your cart.
            </Text>
          ) : (
            <Text
              className="text-ui-fg-subtle"
              data-testid="payway-return-error"
            >
              If you paid, do not pay again: your order is created as soon as
              ABA PayWay confirms the payment, and we will send the
              confirmation by email or Telegram, or contact you. If you did not
              finish paying, go back to checkout and try again.
              <br />
              <span data-testid="payway-return-hold-lost">
                If you took longer than the time we held for you, that time may
                have been given to someone else. Then no booking is made and
                your payment is returned to you automatically. Check your cart:
                if the time is gone, choose another one.
              </span>
            </Text>
          )}
          <div className="flex gap-x-3">
            <Button onClick={tryPlaceOrder} data-testid="payway-retry-button">
              Check again
            </Button>
            <LocalizedClientLink href={noCart ? "/cart" : "/checkout?step=review"}>
              <Button variant="secondary">
                {noCart ? "Back to cart" : "Back to checkout"}
              </Button>
            </LocalizedClientLink>
          </div>
        </>
      )}
    </div>
  )
}
