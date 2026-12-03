import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import {
  AUTH_LIMITS,
  PASSWORD_TOO_SHORT_MESSAGE,
  SIGN_IN_LOCKOUT,
} from "@medusa-platform/medusa-core/api/auth-guards"

// Sign-in protection for wholesale (owner, 2026-12-03): per-IP limits, the
// per-account lockout and the password minimum from the core, without
// CAPTCHA. The client IP comes from a test header (CLIENT_IP_HEADER).
jest.setTimeout(120 * 1000)

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    beforeAll(() => {
      process.env.CLIENT_IP_HEADER = "x-test-ip"
    })
    afterAll(() => {
      delete process.env.CLIENT_IP_HEADER
    })

    const post = (path: string, body: object, ip: string) =>
      api
        .post(path, body, { headers: { "x-test-ip": ip } })
        .then((r) => ({ status: r.status, headers: r.headers, data: r.data }))
        .catch((e) => ({ status: e.response.status, headers: e.response.headers, data: e.response.data }))

    describe("Wholesale sign-in protection", () => {
      it("limits buyer sign-in per IP", async () => {
        let seq = 0
        const attempt = (ip: string) =>
          post("/auth/customer/emailpass", { email: `buyer-${++seq}@example.com`, password: "wrong-pass-1" }, ip)
        for (let i = 0; i < AUTH_LIMITS.login; i++) {
          expect((await attempt("203.0.113.7")).status).toEqual(401)
        }
        expect((await attempt("203.0.113.7")).status).toEqual(429)
        expect((await attempt("203.0.113.8")).status).toEqual(401)
      })

      it("refuses a short password at sign-up", async () => {
        const res = await post("/auth/customer/emailpass/register", { email: "short@example.com", password: "short" }, "203.0.113.9")
        expect(res.status).toEqual(400)
        expect(res.data.message).toEqual(PASSWORD_TOO_SHORT_MESSAGE)
      })

      it("locks one buyer account after too many wrong passwords from any IP", async () => {
        const email = "locked-buyer@example.com"
        const password = "Buyer-Test-Pass-1"
        expect((await post("/auth/customer/emailpass/register", { email, password }, "203.0.113.10")).status).toEqual(200)
        expect((await post("/auth/customer/emailpass", { email, password }, "203.0.113.11")).status).toEqual(200)
        for (let i = 0; i < SIGN_IN_LOCKOUT.failures; i++) {
          expect((await post("/auth/customer/emailpass", { email, password: "wrong-pass-1" }, `203.0.113.${100 + i}`)).status).toEqual(401)
        }
        const locked = await post("/auth/customer/emailpass", { email, password }, "203.0.113.200")
        expect(locked.status).toEqual(429)
        expect(locked.data.message).toMatch(/^Too many wrong passwords/)
        expect(getContainer().resolve(Modules.AUTH)).toBeTruthy()
      })
    })
  },
})
