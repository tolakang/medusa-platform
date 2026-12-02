import {
  districtOptions,
  findDistrict,
  findProvince,
  KH_PROVINCES,
  matchOptions,
  provinceOptions,
} from "../kh-locations"

describe("kh-locations", () => {
  it("holds 25 provinces and their khan/srok", () => {
    expect(KH_PROVINCES).toHaveLength(25)
    expect(KH_PROVINCES.flatMap((p) => p.districts).length).toBeGreaterThan(200)
  })

  it("finds a province by its name, ignoring case and type words", () => {
    expect(findProvince("phnom penh capital")?.name).toEqual("Phnom Penh")
    expect(findProvince("Nowhere")).toBeUndefined()
  })

  it("limits khan/srok to the province and gives the postal code", () => {
    const khans = districtOptions("Phnom Penh")
    expect(khans.length).toBeGreaterThan(0)
    const first = khans[0].value
    expect(findDistrict("Phnom Penh", first)?.postal_code).toMatch(/^12\d{4}$/)
    expect(findDistrict("Siemreap", first)).toBeUndefined()
  })

  it("ranks names that start with the text first", () => {
    const [top] = matchOptions(provinceOptions, "siem")
    expect(top.value).toEqual("Siemreap")
    const [khmer] = matchOptions(provinceOptions, "ភ្នំពេញ")
    expect(khmer.value).toEqual("Phnom Penh")
  })
})
