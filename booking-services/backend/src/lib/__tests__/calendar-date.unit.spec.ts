import { isCalendarDate } from "../calendar-date"

describe("isCalendarDate (F-174)", () => {
  it("accepts real dates, leap day included", () => {
    expect(isCalendarDate("2026-12-05")).toBe(true)
    expect(isCalendarDate("2028-02-29")).toBe(true)
  })
  it("refuses a shape-only match and other shapes", () => {
    for (const bad of ["2026-13-45", "2026-02-30", "2027-02-29", "2026-00-10", "2026-1-5", "tomorrow", "2026-12-05T00:00", "", 5, null]) {
      expect(isCalendarDate(bad)).toBe(false)
    }
  })
})
