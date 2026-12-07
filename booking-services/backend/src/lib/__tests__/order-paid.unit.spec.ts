import { orderIsPaid } from "../order-paid"

describe("orderIsPaid (F-170, F-171)", () => {
  it("is paid when the captured payments cover the total", () => {
    expect(orderIsPaid({ total: 32, payment_collections: [{ captured_amount: 32 }] })).toBe(true)
    expect(orderIsPaid({ total: 32, payment_collections: [{ captured_amount: 20 }, { captured_amount: 12 }] })).toBe(true)
    expect(orderIsPaid({ total: 0, payment_collections: [] })).toBe(true)
  })
  it("a cancelled order is not paid, whatever was captured", () => {
    expect(orderIsPaid({ status: "canceled", total: 0, payment_collections: [] })).toBe(false)
    expect(orderIsPaid({ status: "canceled", total: 32, payment_collections: [{ captured_amount: 32 }] })).toBe(false)
  })
  it("is not paid when short, uncaptured or missing", () => {
    expect(orderIsPaid({ total: 32, payment_collections: [{ captured_amount: 31.99 }] })).toBe(false)
    expect(orderIsPaid({ total: 32, payment_collections: [{ captured_amount: 0 }] })).toBe(false)
    expect(orderIsPaid({ total: 32, payment_collections: [] })).toBe(false)
    expect(orderIsPaid(null)).toBe(false)
  })
})
