import {
  createWorkflow,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk"
import { sendNotificationsStep, useQueryGraphStep } from "@medusajs/medusa/core-flows"
import {
  PAYMENT_REFUNDED_CUSTOMER_TEMPLATE,
  PAYMENT_REFUNDED_STAFF_TEMPLATE,
  REFUND_ALERT_FIELDS,
  refundAlertData,
  refundNoteMatches,
  type RefundAlertPayment,
} from "../lib/refund-alert"
import { TELEGRAM_CUSTOMER_CHANNEL } from "../lib/telegram-customer"

export type NotifyPaymentRefundedInput = {
  id: string
  // Refunds whose note starts with one of these already reach the customer
  // through the app's own message (Booking's cancel emails): staff only.
  skip_customer_note_prefixes?: string[]
}

// Payment refunded → alert to the staff group (channel "telegram") and, owner
// 2026-12-01, a notice to the customer: an email and a message on the customer bot to every chat that
// follows the order (TASKS P1-17); never the staff group's details;
// the order's no_notification silences both. Once per
// refund and recipient: the Notification Module skips a notification whose
// idempotency_key already succeeded. A payment with no order (or no refund)
// sends nothing.
export const notifyPaymentRefundedWorkflow = createWorkflow(
  "notify-payment-refunded",
  function (input: NotifyPaymentRefundedInput) {
    const { data: payments } = useQueryGraphStep({
      entity: "payment",
      fields: REFUND_ALERT_FIELDS,
      filters: { id: input.id },
    })

    const orderId = transform({ payments }, ({ payments }) => {
      const order = (payments[0] as RefundAlertPayment | undefined)?.payment_collection?.order
      // No order: a filter that matches no chat.
      return order?.id ?? "__none__"
    })
    const { data: chats } = useQueryGraphStep({
      entity: "telegram_order_chat",
      fields: ["chat_id"],
      filters: { order_id: orderId },
    }).config({ name: "refund-order-chats" })

    const notifications = transform({ payments, chats, input }, ({ payments, chats, input }) => {
      const data = refundAlertData(payments[0] as RefundAlertPayment | undefined)
      if (!data) {
        return []
      }
      const common = {
        data,
        trigger_type: "payment.refunded",
        resource_id: data.order.id,
        resource_type: "order",
      }
      // no_notification on the order silences the customer, as for status updates.
      const customer =
        !data.order.no_notification && !refundNoteMatches(data, input.skip_customer_note_prefixes)
      const emailKey = `payment-refunded:email:${data.refund.id}`
      return [
        {
          ...common,
          // The Telegram provider always posts to its configured staff chat.
          to: "staff",
          channel: "telegram",
          template: PAYMENT_REFUNDED_STAFF_TEMPLATE,
          idempotency_key: `payment-refunded:telegram:${data.refund.id}`,
        },
        ...(customer && data.order.email
          ? [
              {
                ...common,
                to: data.order.email,
                channel: "email",
                template: PAYMENT_REFUNDED_CUSTOMER_TEMPLATE,
                idempotency_key: emailKey,
                // Also sent to Resend as its Idempotency-Key header.
                provider_data: { idempotency_key: emailKey },
              },
            ]
          : []),
        ...(customer ? chats : []).map((chat: { chat_id: string }) => ({
          ...common,
          to: chat.chat_id,
          channel: TELEGRAM_CUSTOMER_CHANNEL,
          template: PAYMENT_REFUNDED_CUSTOMER_TEMPLATE,
          idempotency_key: `payment-refunded:telegram_customer:${data.refund.id}:${chat.chat_id}`,
        })),
      ]
    })

    // An empty list creates nothing (@medusajs/notification createNotifications_).
    const sent = sendNotificationsStep(notifications)
    return new WorkflowResponse(sent)
  }
)
