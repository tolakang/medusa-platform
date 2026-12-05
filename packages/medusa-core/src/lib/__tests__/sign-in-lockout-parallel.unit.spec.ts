import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { EventEmitter } from "node:events"
import { lockAfterFailedSignIns } from "../../api/auth-guards"
import { FixedWindowLimiter } from "../rate-limit"

// Audit A3 (F-123): a burst of parallel guesses arrives before the first
// answer, so the attempts must be counted on arrival, not at the finish.
function start(guard: ReturnType<typeof lockAfterFailedSignIns>, email: string) {
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      this.headers[name] = value
    },
    status(code: number) {
      this.statusCode = code
      return this
    },
    json() {
      return this
    },
  })
  let passed = false
  guard({ body: { email } } as MedusaRequest, res as unknown as MedusaResponse, () => {
    passed = true
  })
  return { res, passed }
}

const answer = (attempt: ReturnType<typeof start>, status: number) => {
  attempt.res.statusCode = status
  attempt.res.emit("finish")
}

describe("lockAfterFailedSignIns, parallel attempts", () => {
  it("lets only `failures` guesses through a burst that has no answer yet", () => {
    const guard = lockAfterFailedSignIns("customer", { failures: 3, windowSeconds: 900 })
    const burst = Array.from({ length: 20 }, () => start(guard, "burst@example.com"))
    expect(burst.filter((r) => r.passed)).toHaveLength(3)
    expect(burst.filter((r) => !r.passed && r.res.statusCode === 429)).toHaveLength(17)
  })

  it("takes an attempt back when the answer is no verdict on the password, and clears on success", () => {
    const guard = lockAfterFailedSignIns("customer", { failures: 2, windowSeconds: 900 })
    for (let i = 0; i < 5; i++) {
      const a = start(guard, "v@example.com")
      expect(a.passed).toBe(true)
      answer(a, 400)
    }
    answer(start(guard, "v@example.com"), 200)
    answer(start(guard, "v@example.com"), 401)
    answer(start(guard, "v@example.com"), 401)
    expect(start(guard, "v@example.com").passed).toBe(false)
  })

  it("keeps an attempt counted when the caller hangs up before the answer", () => {
    const guard = lockAfterFailedSignIns("customer", { failures: 2, windowSeconds: 900 })
    start(guard, "h@example.com").res.emit("close")
    start(guard, "h@example.com").res.emit("close")
    expect(start(guard, "h@example.com").passed).toBe(false)
  })
})

describe("FixedWindowLimiter memory (audit A4, F-123)", () => {
  it("cuts a long key, and a cut key still counts", () => {
    const limiter = new FixedWindowLimiter()
    const long = `account:${"x".repeat(5_000)}`
    expect(limiter.hit(long, 1, 60_000, 1).allowed).toBe(true)
    expect(limiter.hit(long, 1, 60_000, 2).allowed).toBe(false)
    expect(limiter.peek(long, 3)?.count).toBe(2)
  })

  it("releases one counted request and forgets the key at zero", () => {
    const limiter = new FixedWindowLimiter()
    limiter.hit("k", 5, 60_000, 1)
    limiter.hit("k", 5, 60_000, 2)
    limiter.release("k", 3)
    expect(limiter.peek("k", 3)?.count).toBe(1)
    limiter.release("k", 3)
    expect(limiter.peek("k", 3)).toBeUndefined()
  })

  it("stays bounded when every key is still inside its window", () => {
    const limiter = new FixedWindowLimiter()
    for (let i = 0; i < 60_000; i++) limiter.hit(`ip:${i}`, 10, 3_600_000, 1_000)
    const size = (limiter as unknown as { windows: Map<string, unknown> }).windows.size
    expect(size).toBeLessThanOrEqual(50_001)
    expect(limiter.peek("ip:59999", 1_001)).toBeDefined()
    expect(limiter.peek("ip:0", 1_001)).toBeUndefined()
  })
})
