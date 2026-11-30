import { defaultFirst } from "../sellable-currencies"

describe("defaultFirst", () => {
  it("puts the shop's default currency first, the rest sorted", () => {
    expect(defaultFirst(["usd", "eur", "khr"], "usd")).toEqual(["usd", "eur", "khr"])
  })

  it("keeps the sorted list when the default isn't sold", () => {
    expect(defaultFirst(["usd", "eur"], "khr")).toEqual(["eur", "usd"])
    expect(defaultFirst(["usd", "eur"])).toEqual(["eur", "usd"])
  })
})
