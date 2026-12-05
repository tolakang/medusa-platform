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

// F-137: a password typed while signed in (change password) counts in the same
// lockout as sign-in.
import { startPasswordAttempt } from "../../api/auth-guards"

describe("startPasswordAttempt (change password)", () => {
  const options = { failures: 3, windowSeconds: 900 }
  const wrong = (email: string, scope?: never) => {
    const attempt = startPasswordAttempt("customer", email, options)
    attempt.settle("wrong", scope)
    return attempt
  }

  it("locks after too many wrong current passwords, before the password is checked", () => {
    for (let i = 0; i < 3; i++) expect(wrong("p1@example.com").lockedSeconds).toBe(0)
    expect(startPasswordAttempt("customer", "P1@Example.com ", options).lockedSeconds).toBeGreaterThan(0)
  })

  it("shares the count with sign-in for the same actor and email", () => {
    const guard = lockAfterFailedSignIns("customer", options)
    signIn(guard, "p2@example.com", 401)
    signIn(guard, "p2@example.com", 401)
    wrong("p2@example.com")
    expect(signIn(guard, "p2@example.com", 200)).toMatchObject({ passed: false, status: 429 })
    // Another actor type is counted apart.
    expect(startPasswordAttempt("seller", "p2@example.com", options).lockedSeconds).toBe(0)
  })

  it("counts attempts that arrive together, clears on success and takes back errors", () => {
    const burst = [1, 2, 3].map(() => startPasswordAttempt("customer", "p3@example.com", options))
    expect(burst.every((a) => a.lockedSeconds === 0)).toBe(true)
    expect(startPasswordAttempt("customer", "p3@example.com", options).lockedSeconds).toBeGreaterThan(0)
    burst.forEach((a) => a.settle("wrong"))

    const ok = startPasswordAttempt("customer", "p4@example.com", options)
    wrong("p4@example.com")
    wrong("p4@example.com")
    ok.settle("success")
    expect(startPasswordAttempt("customer", "p4@example.com", options).lockedSeconds).toBe(0)

    for (let i = 0; i < 5; i++) startPasswordAttempt("customer", "p5@example.com", options).settle("error")
    expect(startPasswordAttempt("customer", "p5@example.com", options).lockedSeconds).toBe(0)
  })
})
