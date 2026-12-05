import { strict as assert } from "node:assert"
import { describe, it } from "node:test"
import { forgetRegister, registerToResume, rememberRegister, REGISTER_KEY } from "../resume.ts"

const memory = () => {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}

describe("resuming the register after a reload (F-161)", () => {
  it("resumes for the cashier who chose it", () => {
    const s = memory()
    rememberRegister("reg_1", "csh_a", s)
    assert.equal(registerToResume("csh_a", s), "reg_1")
  })
  it("does not resume for another cashier on the same tablet", () => {
    const s = memory()
    rememberRegister("reg_1", "csh_a", s)
    assert.equal(registerToResume("csh_b", s), null)
  })
  it("ignores an older plain-id value and garbage", () => {
    const s = memory()
    s.setItem(REGISTER_KEY, "reg_1")
    assert.equal(registerToResume("csh_a", s), null)
    s.setItem(REGISTER_KEY, "{")
    assert.equal(registerToResume("csh_a", s), null)
  })
  it("forgets on sign-out", () => {
    const s = memory()
    rememberRegister("reg_1", "csh_a", s)
    forgetRegister(s)
    assert.equal(registerToResume("csh_a", s), null)
  })
})
