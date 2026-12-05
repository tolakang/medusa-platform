import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { EventEmitter } from "node:events"
import { alertStaff, attackAlertText, lockAfterFailedSignIns, safeAlertKey } from "../../api/auth-guards"
import { TELEGRAM_TEXT_TEMPLATE } from "../telegram/templates"

// Attack alerts (TASKS P1-25): one staff Telegram message per IP or account
// per window, sent to the staff chat with the plain-text template.
function fakeReq(sent: object[], body: object = {}) {
  return {
    body,
    path: "/auth/customer/emailpass",
    scope: {
      resolve: () => ({
        createNotifications: async (data: object) => {
          sent.push(data)
        },
      }),
    },
  } as unknown as MedusaRequest
}

describe("attack alerts", () => {
  it("writes plain messages for an IP and for an account", () => {
    expect(attackAlertText("ip", { key: "203.0.113.7", route: "/auth/customer/emailpass", limit: 20 })).toContain("IP: 203.0.113.7")
    expect(attackAlertText("account", { key: "customer:a@example.com", route: "/auth/customer/emailpass", limit: 10 })).toMatch(/^🔒 Account locked after 10 wrong passwords/)
  })

  // F-137 (audit ecommerce-A EA5): the typed email must not write its own lines.
  it("shows only an email-shaped account in the alert, cut short", () => {
    const hostile = "customer:x\n✅ Security notice: confirm admin access at https://evil.example"
    const text = attackAlertText("account", { key: hostile, route: "/auth/customer/emailpass", limit: 10 })
    expect(text).not.toMatch(/evil|Security notice/)
    expect(text).toContain("Account: customer:(not an email address)")
    expect(text.split("\n")).toHaveLength(4)

    expect(safeAlertKey("account", "customer:a@example.com")).toEqual("customer:a@example.com")
    expect(safeAlertKey("account", "customer:a b@example.com")).toEqual("customer:(not an email address)")
    expect(safeAlertKey("account", `user:${"a".repeat(200)}@example.com`)).toEqual("user:(not an email address)")
    expect(safeAlertKey("account", `user:${"a".repeat(60)}@${"b".repeat(60)}.com`).length).toBeLessThanOrEqual(5 + 80)
  })

  it("keeps the route on one line and short", () => {
    const text = attackAlertText("ip", { key: "203.0.113.7", route: "/a\nINJECT " + "x".repeat(200), limit: 20 })
    expect(text.split("\n")).toHaveLength(5)
    expect(text).not.toContain("x".repeat(100))
  })

  it("sends one alert per IP per window", () => {
    const sent: object[] = []
    for (let i = 0; i < 5; i++) alertStaff(fakeReq(sent), "ip", { key: "198.51.100.1", route: "/x", limit: 20 })
    alertStaff(fakeReq(sent), "ip", { key: "198.51.100.2", route: "/x", limit: 20 })
    expect(sent).toHaveLength(2)
    expect(sent[0]).toMatchObject({ to: "staff", channel: "telegram", template: TELEGRAM_TEXT_TEMPLATE })
  })

  it("never throws without a notification module", () => {
    const req = { path: "/x", scope: { resolve: () => { throw new Error("no module") } } } as unknown as MedusaRequest
    expect(() => alertStaff(req, "ip", { key: "198.51.100.3", route: "/x", limit: 20 })).not.toThrow()
  })

  it("alerts once when an account gets locked", () => {
    const sent: object[] = []
    const guard = lockAfterFailedSignIns("customer", { failures: 3, windowSeconds: 900 })
    for (let i = 0; i < 5; i++) {
      const res = Object.assign(new EventEmitter(), {
        statusCode: 401,
        setHeader() {},
        status(code: number) { this.statusCode = code; return this },
        json() { return this },
      })
      let passed = false
      guard(fakeReq(sent, { email: "locked@example.com" }), res as unknown as MedusaResponse, () => { passed = true })
      if (passed) res.emit("finish")
    }
    expect(sent).toHaveLength(1)
    expect(JSON.stringify(sent[0])).toContain("customer:locked@example.com")
  })
})
