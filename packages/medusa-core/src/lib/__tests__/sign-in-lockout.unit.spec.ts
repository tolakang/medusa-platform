import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { EventEmitter } from "node:events"
import { lockAfterFailedSignIns } from "../../api/auth-guards"

// Per-account lockout (owner, 2026-12-03): wrong passwords are counted per
// actor + email from the response status; a right password clears the count.
function signIn(guard: ReturnType<typeof lockAfterFailedSignIns>, email: string, outcome: number) {
  const res = Object.assign(new EventEmitter(), {
    statusCode: outcome,
    headers: {} as Record<string, string>,
    body: undefined as unknown,
    setHeader(name: string, value: string) {
      this.headers[name] = value
    },
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(body: unknown) {
      this.body = body
      return this
    },
  })
  let passed = false
  guard({ body: { email } } as MedusaRequest, res as unknown as MedusaResponse, () => {
    passed = true
  })
  if (passed) res.emit("finish")
  return { passed, status: res.statusCode, headers: res.headers, body: res.body as { message?: string } }
}

describe("lockAfterFailedSignIns", () => {
  const options = { failures: 3, windowSeconds: 900 }

  it("locks one email after too many wrong passwords, even for the right one", () => {
    const guard = lockAfterFailedSignIns("customer", options)
    for (let i = 0; i < 3; i++) expect(signIn(guard, "a@example.com", 401).passed).toBe(true)
    const locked = signIn(guard, "A@Example.com ", 200)
    expect(locked).toMatchObject({ passed: false, status: 429 })
    expect(Number(locked.headers["Retry-After"])).toBeGreaterThan(0)
    expect(locked.body.message).toMatch(/^Too many wrong passwords/)
    expect(signIn(guard, "b@example.com", 401).passed).toBe(true)
  })

  it("clears the count after a right password", () => {
    const guard = lockAfterFailedSignIns("customer", options)
    signIn(guard, "c@example.com", 401)
    signIn(guard, "c@example.com", 401)
    signIn(guard, "c@example.com", 200)
    for (let i = 0; i < 3; i++) expect(signIn(guard, "c@example.com", 401).passed).toBe(true)
    expect(signIn(guard, "c@example.com", 200).passed).toBe(false)
  })

  it("counts each actor type apart and ignores other errors", () => {
    const customer = lockAfterFailedSignIns("customer", options)
    const vendor = lockAfterFailedSignIns("vendor", options)
    for (let i = 0; i < 3; i++) signIn(customer, "d@example.com", 401)
    expect(signIn(vendor, "d@example.com", 200).passed).toBe(true)
    for (let i = 0; i < 5; i++) signIn(vendor, "e@example.com", 400)
    expect(signIn(vendor, "e@example.com", 200).passed).toBe(true)
  })
})
