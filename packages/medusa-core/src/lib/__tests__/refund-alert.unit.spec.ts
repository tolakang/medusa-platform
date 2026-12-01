import { escapeHtml } from "../order-notification"
import { renderOrderEmail } from "../resend/order-email"
import { renderMessage } from "../telegram/templates"
import {
  PAYMENT_REFUNDED_CUSTOMER_TEMPLATE,
  refundCustomerEmail,
  refundCustomerMessage,
  refundNoteMatches,
  refundAlertData,
  refundAlertStaffMessage,
  type RefundAlertPayment,
} from "../refund-alert"

const payment = (refunds: RefundAlertPayment["refunds"]): RefundAlertPayment => ({
  id: "pay_1",
  amount: 166.5,
  currency_code: "usd",
  refunds,
  payment_collection: {
    order: {
      id: "order_1",
      display_id: 4,
      email: "customer@example.com",
      shipping_address: { first_name: "Dara", last_name: "Sok", phone: "+855 12 345 678" },
    },
  },
})

describe("refund alert", () => {
  it("describes the newest refund and the total refunded", () => {
    const data = refundAlertData(
      payment([
        { id: "ref_1", amount: 20, created_at: "2026-11-15T01:00:00Z" },
        {
          id: "ref_2",
          amount: 146.5,
          created_at: "2026-11-15T01:13:47Z",
          note: "Wrong price",
          refund_reason: { label: "Pricing Error" },
        },
      ])
    )
    expect(data).toEqual({
      order: {
        id: "order_1",
        display_id: 4,
        email: "customer@example.com",
        name: "Dara Sok",
        phone: "+855 12 345 678",
        no_notification: null,
      },
      refund: { id: "ref_2", amount: 146.5, reason: "Pricing Error", note: "Wrong price" },
      currency_code: "usd",
      refunded_total: 166.5,
      payment_amount: 166.5,
    })
    expect(refundAlertStaffMessage(data)).toBe(
      [
        "💸 Refund on order #4 — $146.50",
        "Reason: Pricing Error",
        "Note: Wrong price",
        "Refunded so far: $166.50 of $166.50 paid",
        "Customer: Dara Sok, customer@example.com",
        "Phone: +855 12 345 678",
      ].join("\n")
    )
  })

  it("leaves out what the order doesn't have (a till sale has no address)", () => {
    const p = payment([{ id: "ref_1", amount: 45 }])
    p.payment_collection!.order = { id: "order_2", display_id: 7 }
    expect(refundAlertStaffMessage(refundAlertData(p))).toBe(
      ["💸 Refund on order #7 — $45.00", "Refunded so far: $45.00 of $166.50 paid"].join("\n")
    )
  })

  it("sends nothing without an order or a refund", () => {
    expect(refundAlertData(undefined)).toBeNull()
    expect(refundAlertData(payment([]))).toBeNull()
    const p = payment([{ id: "ref_1", amount: 5 }])
    p.payment_collection = null
    expect(refundAlertData(p)).toBeNull()
  })
})

describe("customer refund notice", () => {
  const partial = refundAlertData(
    payment([
      {
        id: "ref_1",
        amount: 5.5,
        created_at: "2026-12-01T01:00:00Z",
        note: "Staff-only note",
        refund_reason: { label: "Shipping Issue" },
      },
    ])
  )

  it("tells the customer the amount, reason and total, never the staff note or phone", () => {
    const text = refundCustomerMessage(partial)
    expect(text).toBe(
      [
        "💸 We have refunded $5.50 for order #4.",
        "Reason: Shipping Issue",
        "Refunded so far: $5.50 of $166.50 paid.",
        "It goes back to the way you paid; when it shows depends on your bank.",
      ].join("\n")
    )
    expect(text).not.toContain("Staff-only")
    expect(text).not.toContain("+855")
    expect(renderMessage(PAYMENT_REFUNDED_CUSTOMER_TEMPLATE, partial as never)).toBe(text)
  })

  it("leaves out the running total on a full refund", () => {
    const full = refundAlertData(payment([{ id: "ref_9", amount: 166.5 }]))
    expect(refundCustomerMessage(full)).not.toContain("Refunded so far")
  })

  it("renders an escaped email through the core renderer", () => {
    const named = { ...partial!, order: { ...partial!.order, name: "<b>Dara</b>" } }
    const email = renderOrderEmail(PAYMENT_REFUNDED_CUSTOMER_TEMPLATE, named as never)
    expect(email?.subject).toBe("Refund for order #4")
    expect(email?.html).toContain("We have refunded $5.50 for order #4.")
    expect(email?.html).toContain("Hello &lt;b&gt;Dara&lt;/b&gt;,")
    expect(email?.html).not.toContain("Staff-only")
    expect(refundCustomerEmail(null, escapeHtml).subject).toBe("Refund for order")
  })

  it("matches skip prefixes on the newest refund's note only", () => {
    const booking = refundAlertData(
      payment([{ id: "r", amount: 1, note: "Booking bk_1 cancelled by the shop: refunded in full." }])
    )
    expect(refundNoteMatches(booking, ["Booking ", "Event package "])).toBe(true)
    expect(refundNoteMatches(booking, undefined)).toBe(false)
    expect(refundNoteMatches(partial, ["Booking "])).toBe(false)
    expect(refundNoteMatches(refundAlertData(payment([{ id: "r", amount: 1 }])), ["Booking "])).toBe(false)
  })
})
