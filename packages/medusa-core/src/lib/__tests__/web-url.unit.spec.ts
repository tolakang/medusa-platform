import { isWebUrl } from "../web-url"

describe("isWebUrl (audit A5, F-124)", () => {
  it("accepts http and https links", () => {
    expect(isWebUrl("https://example.com/a.png")).toBe(true)
    expect(isWebUrl("http://example.com/track?id=1")).toBe(true)
  })

  it("refuses other schemes and text that is no URL", () => {
    for (const bad of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<b>x</b>", "ftp://example.com", "//example.com", "example.com", ""]) {
      expect(isWebUrl(bad)).toBe(false)
    }
  })
})
