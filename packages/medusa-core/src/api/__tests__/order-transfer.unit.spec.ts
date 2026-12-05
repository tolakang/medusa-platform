import { orderTransferRoutes, refuseOrderTransfer } from "../order-access"

// F-134: Medusa's order transfer routes are refused with 404 in every app.
describe("orderTransferRoutes", () => {
  it("covers request, cancel, accept and decline, all as POST", () => {
    const routes = orderTransferRoutes()
    expect(routes.map((r) => r.matcher).sort()).toEqual([
      "/store/orders/:id/transfer/accept",
      "/store/orders/:id/transfer/cancel",
      "/store/orders/:id/transfer/decline",
      "/store/orders/:id/transfer/request",
    ])
    for (const route of routes) {
      expect(route.method).toEqual(["POST"])
      expect(route.middlewares).toEqual([refuseOrderTransfer])
    }
  })

  it("refuses with a not_found error that names the order id", () => {
    const next = jest.fn()
    refuseOrderTransfer({ params: { id: "order_1" } } as never, {} as never, next)
    expect(next.mock.calls[0][0]).toMatchObject({ type: "not_found", message: "Order with id: order_1 was not found" })
  })
})
