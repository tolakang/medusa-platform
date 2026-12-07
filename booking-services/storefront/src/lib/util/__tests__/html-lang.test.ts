import assert from "node:assert/strict"
import { test } from "node:test"

import { htmlLang } from "../html-lang.ts"

test("the page language follows the chosen locale, English otherwise (F-181)", () => {
  assert.equal(htmlLang("km"), "km")
  assert.equal(htmlLang("km-KH"), "km-KH")
  assert.equal(htmlLang("en-US"), "en-US")
  assert.equal(htmlLang(null), "en")
  assert.equal(htmlLang(""), "en")
  assert.equal(htmlLang("not a locale!"), "en")
})
