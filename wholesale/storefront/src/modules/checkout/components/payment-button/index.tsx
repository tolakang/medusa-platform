"use client"

import { isManual, isPayway } from "@/lib/constants"
import { createCartApproval, placeOrder, startPaywayPayment } from "@/lib/data/cart"
import ErrorMessage from "@/modules/checkout/components/error-message"
import Button from "@/modules/common/components/button"
import Spinner from "@/modules/common/icons/spinner"
import { cartAwaitsApproval, requiredApprovalTypes } from "@/lib/util/cart-approval"
import { B2BCart, B2BCustomer } from "@/types"
import { ApprovalStatusType } from "@/types/approval"
import { Container, Text, toast } from "@medusajs/ui"
import React, { useState } from "react"

type PaymentButtonProps = {
  cart: B2BCart
  customer?: B2BCustomer | null
  "data-testid": string
}

const completeCart = async (cart: B2BCart) => {
  const response = await placeOrder(cart.id).catch((err) => {
    if (!err.message.includes("NEXT_REDIRECT")) {
      throw new Error(err)
    }
  })

  if (response?.type === "cart") {
    throw new Error(response.error.message)
  }
}

const PaymentButton: React.FC<PaymentButtonProps> = ({
  cart,
  customer,
  "data-testid": dataTestId,
}) => {
  const notReady =
    !cart ||
    !cart.shipping_address ||
    !cart.billing_address ||
    !cart.email ||
    (cart.shipping_methods?.length ?? 0) < 1


  // TODO: Add this once gift cards are implemented
  // const paidByGiftcard =
  //   cart?.gift_cards && cart?.gift_cards?.length > 0 && cart?.total === 0

  // if (paidByGiftcard) {
  //   return <GiftCardPaymentButton />
  // }

  // A company admin's own cart skips the company-admin approval, and carts
  // under the threshold need none (same rule as the backend).
  if (cartAwaitsApproval(cart, customer)) {
    return (
      <RequestApprovalButton cart={cart} customer={customer} notReady={notReady} />
    )
  }

  const paymentSession = cart.payment_collection?.payment_sessions?.[0]

  switch (true) {
    case isPayway(paymentSession?.provider_id):
      return (
        <PaywayPaymentButton notReady={notReady} data-testid={dataTestId} />
      )
    case isManual(paymentSession?.provider_id):
      return (
        <ManualTestPaymentButton
          notReady={notReady}
          data-testid={dataTestId}
          cart={cart}
        />
      )
    default:
      return <Button disabled>Select a payment method</Button>
  }
}

// ABA PayWay (TASKS P4-12, as ecommerce P1-03): gets a freshly signed PayWay
// form from the backend and posts it from the browser (PayWay's "hosted
// view"). The buyer pays on PayWay's page and comes back to
// /checkout/payway-return, where the order is placed once PayWay confirms.
const PaywayPaymentButton = ({
  notReady,
  "data-testid": dataTestId,
}: {
  notReady: boolean
  "data-testid"?: string
}) => {
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const handlePayment = async () => {
    setSubmitting(true)
    setErrorMessage(null)
    const started = await startPaywayPayment()
    if ("error" in started) {
      // The backend refuses a new payment while the previous PayWay
      // transaction is paid (a PayWay page left open): then the order is
      // placed from that payment (placeOrder redirects to the confirmation).
      const placed = await placeOrder().catch((err) => {
        if (err instanceof Error && err.message === "NEXT_REDIRECT") {
          throw err
        }
        return null
      })
      setErrorMessage(
        placed?.type === "cart" ? placed.error?.message ?? started.error : started.error
      )
      setSubmitting(false)
      return
    }
    const element = document.createElement("form")
    element.method = "POST"
    element.action = started.checkout_url
    for (const [name, value] of Object.entries(started.form)) {
      const input = document.createElement("input")
      input.type = "hidden"
      input.name = name
      input.value = value
      element.appendChild(input)
    }
    document.body.appendChild(element)
    element.submit()
  }

  return (
    <>
      <Button
        disabled={notReady}
        isLoading={submitting}
        onClick={handlePayment}
        size="large"
        data-testid={dataTestId}
      >
        Pay with ABA PayWay
      </Button>
      <ErrorMessage
        error={errorMessage}
        data-testid="payway-payment-error-message"
      />
    </>
  )
}

const RequestApprovalButton = ({
  cart,
  customer,
  notReady,
}: {
  cart: B2BCart
  customer?: B2BCustomer | null
  notReady: boolean
}) => {
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const types = requiredApprovalTypes(cart, customer)
  const requires_admin_approval = types.includes("admin")
  const requires_sales_manager_approval = types.includes("sales_manager")

  const cartApprovalStatus = cart?.approval_status?.status

  const isPendingAdminApproval =
    cartApprovalStatus === ApprovalStatusType.PENDING

  const createApproval = async () => {
    setSubmitting(true)
    setErrorMessage(null)

    // The action returns refusals (credit limit, already approved): a thrown
    // server-action message never reaches the browser.
    const result = await createCartApproval(cart.id, cart.customer!.id)
    if (result && "error" in result) {
      setErrorMessage(result.error)
      toast.error(result.error)
    }

    setSubmitting(false)
  }

  return (
    <>
      <Container className="flex flex-col gap-y-2">
        <Text className="text-neutral-700-950 text-xs text-center">
          {requires_admin_approval && requires_sales_manager_approval
            ? "This order requires approval by both a company admin and a sales manager."
            : requires_admin_approval
            ? "This order requires approval by a company admin."
            : "This order requires approval by a sales manager."}
        </Text>
        <Button
          className="w-full h-10 rounded-full shadow-none"
          disabled={notReady || isPendingAdminApproval}
          onClick={createApproval}
          isLoading={submitting}
        >
          {isPendingAdminApproval ? "Approval Requested" : "Request Approval"}
        </Button>
        <ErrorMessage
          error={errorMessage}
          data-testid="request-approval-error-message"
        />
      </Container>
    </>
  )
}

const GiftCardPaymentButton = ({ cart }: { cart: B2BCart }) => {
  const [submitting, setSubmitting] = useState(false)

  const handleOrder = async () => {
    setSubmitting(true)
    await completeCart(cart)
  }

  return (
    <Button
      onClick={handleOrder}
      isLoading={submitting}
      data-testid="submit-order-button"
    >
      Place order
    </Button>
  )
}

const ManualTestPaymentButton = ({
  notReady,
  cart,
}: {
  notReady: boolean
  cart: B2BCart
}) => {
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const onPaymentCompleted = async () => {
    await completeCart(cart)
      .catch((err) => {
        setErrorMessage(paymentError(err))
      })
      .finally(() => {
        setSubmitting(false)
      })
  }

  const handlePayment = () => {
    setSubmitting(true)

    onPaymentCompleted()
  }

  return (
    <>
      <Button
        className="w-full"
        disabled={notReady}
        isLoading={submitting}
        onClick={handlePayment}
        size="large"
        data-testid="submit-order-button"
      >
        Place order
      </Button>
      <ErrorMessage
        error={errorMessage}
        data-testid="manual-payment-error-message"
      />
    </>
  )
}

export default PaymentButton

// A failed payment in plain words, keeping the provider's reason when there
// is a readable one (design critique, 2026-11-23). Production hides server
// action messages behind a generic Next.js text, so that one is dropped.
function paymentError(err: unknown): string {
  const reason = err instanceof Error ? err.message : String(err ?? "")
  const base = "The payment didn't go through. Your cart is saved: try again or choose another payment method."
  return !reason || /Server Components render|digest/i.test(reason) ? base : `${base} (${reason})`
}
