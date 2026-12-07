import assert from "node:assert/strict"
import { test } from "node:test"
import { isStaticFilePath } from "../util/static-path.ts"

test("files are static", () => {
  for (const path of ["/favicon.ico", "/kh/logo.svg", "/images/a.PNG", "/robots.txt", "/_next/static/x.js"]) {
    assert.equal(isStaticFilePath(path), true, path)
  }
})

test("a page whose handle has a dot is not a file (it must pass the sign-in gate)", () => {
  for (const path of ["/kh/products/a.b", "/kh/store/x.y", "/kh/categories/v1.5", "/kh/account", "/kh/products/tea.html"]) {
    assert.equal(isStaticFilePath(path), false, path)
  }
})
