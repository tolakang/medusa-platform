import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework"
import { notifyPaymentRefundedWorkflow } from "../workflows/notify-payment-refunded"

// Library mode (BUILD_PLAN.md §4.1): an app turns this on with a one-line
// file in its own src/subscribers:
//   export { default, config } from "@medusa-platform/medusa-core/subscribers/payment-refunded-alert"
// payment.refunded carries the payment's ID (@medusajs/utils PaymentEvents).
// Staff alert plus the customer notice (owner, 2026-12-01). An app whose own
// message already tells the customer about some refunds builds its handler
// with refundedHandler({ skipCustomerNotePrefixes }) (Booking's cancels).
export const refundedHandler = (options: { skipCustomerNotePrefixes?: string[] } = {}) =>
  async function paymentRefundedAlert({ event: { data }, container }: SubscriberArgs<{ id: string }>) {
    await notifyPaymentRefundedWorkflow(container).run({
      input: { id: data.id, skip_customer_note_prefixes: options.skipCustomerNotePrefixes },
    })
  }

export default refundedHandler()

export const config: SubscriberConfig = {
  event: "payment.refunded",
}
