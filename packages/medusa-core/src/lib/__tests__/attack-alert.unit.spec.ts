import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { EventEmitter } from "node:events"
import { alertStaff, attackAlertText, lockAfterFailedSignIns } from "../../api/auth-guards"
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
