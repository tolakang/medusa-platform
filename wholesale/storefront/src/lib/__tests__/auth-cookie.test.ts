import assert from "node:assert/strict"
import { test } from "node:test"
import { authCookieOptions } from "../util/auth-cookie.ts"

// TASKS F-240: a "strict" cookie is not sent when ABA PayWay sends the buyer
// back, which signed a buyer out right after paying.
test("the sign-in cookie is lax, not strict", () => {
  assert.equal(authCookieOptions("production").sameSite, "lax")
  assert.equal(authCookieOptions("development").sameSite, "lax")
})

test("the sign-in cookie is httpOnly, secure in production and lasts 7 days", () => {
  const prod = authCookieOptions("production")
  assert.equal(prod.httpOnly, true)
  assert.equal(prod.secure, true)
  assert.equal(prod.maxAge, 604800)
  assert.equal(authCookieOptions("development").secure, false)
})
