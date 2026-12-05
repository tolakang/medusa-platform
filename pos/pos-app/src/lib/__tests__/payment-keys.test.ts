import { strict as assert } from "node:assert"
import { describe, it } from "node:test"
import { enterCompletesSale } from "../payment-keys.ts"

// A stand-in for a DOM element: closest() answers for the selectors it carries.
const el = (tagName: string, attrs: string[] = []) => ({
  tagName,
  closest: (selector: string) => (attrs.includes(selector) ? {} : null),
})
const never = () => false
const always = () => true

describe("Enter on the payment screen (F-160)", () => {
  it("never completes the sale from the scan field (a scanner ends codes with Enter)", () => {
    assert.equal(enterCompletesSale(el("INPUT", ["[data-scan]"]), never), false)
  })
  it("leaves Enter on Back to the button", () => {
    assert.equal(enterCompletesSale(el("BUTTON", ["[data-no-enter]"]), never), false)
  })
  it("leaves Enter in the cash field to the form's own submit", () => {
    assert.equal(enterCompletesSale(el("INPUT"), always), false)
  })
  it("completes from the body, or a quick-cash or method button (keyboard paying)", () => {
    assert.equal(enterCompletesSale(null, never), true)
    assert.equal(enterCompletesSale(el("BODY"), never), true)
    assert.equal(enterCompletesSale(el("BUTTON"), never), true)
  })
})
