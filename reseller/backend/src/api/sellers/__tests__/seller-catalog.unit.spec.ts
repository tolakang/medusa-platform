import { lowestPrice } from "../seller-catalog"

const variants = [
  { prices: [{ amount: 10, currency_code: "eur" }, { amount: 15, currency_code: "usd" }] },
  { prices: [{ amount: 12, currency_code: "eur" }, { amount: 14, currency_code: "usd" }] },
]

describe("lowestPrice", () => {
  it("uses the shop's default currency when the product has it", () => {
    expect(lowestPrice(variants, "usd")).toEqual({ amount: 14, currency_code: "usd" })
  })

  it("falls back to the first currency found", () => {
    expect(lowestPrice(variants, "khr")).toEqual({ amount: 10, currency_code: "eur" })
    expect(lowestPrice(variants)).toEqual({ amount: 10, currency_code: "eur" })
  })

  it("is null without prices", () => {
    expect(lowestPrice([{ prices: [] }], "usd")).toBeNull()
  })
})
