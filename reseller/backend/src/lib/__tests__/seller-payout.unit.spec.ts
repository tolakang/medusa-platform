import {
  isPayoutDay,
  netPayoutLines,
  nextPayoutDate,
  payoutCutoff,
  payoutDay,
  payoutPhase,
  summarizeBySeller,
} from "../../modules/seller/payout"

// TASKS P5-05: payout day, cutoff and totals.

describe("payout day", () => {
  it.each([
    ["1", 1],
    ["15", 15],
    ["28", 28],
    [undefined, 1],
    ["", 1],
    ["0", 1],
    ["29", 1],
    ["31", 1],
    ["2.5", 1],
    ["x", 1],
  ])("RESELLER_PAYOUT_DAY=%p is day %p", (raw, day) => {
    expect(payoutDay({ RESELLER_PAYOUT_DAY: raw })).toEqual(day)
  })

  it("is the matching UTC day of the month", () => {
    const env = { RESELLER_PAYOUT_DAY: "10" }
    expect(isPayoutDay(new Date("2026-11-10T02:00:00Z"), env)).toBe(true)
    expect(isPayoutDay(new Date("2026-11-11T02:00:00Z"), env)).toBe(false)
  })
})

describe("payout cutoff", () => {
  it("is the 1st of the month, so last month's commissions are due", () => {
    expect(payoutCutoff(new Date("2026-11-10T02:00:00Z")).toISOString()).toEqual(
      "2026-11-01T00:00:00.000Z"
    )
    expect(payoutCutoff(new Date("2027-01-01T00:30:00Z")).toISOString()).toEqual(
      "2027-01-01T00:00:00.000Z"
    )
  })
})

describe("totals per seller", () => {
  it("adds up per seller and currency, in cents", () => {
    expect(
      summarizeBySeller([
        { seller_id: "b", currency_code: "usd", amount: 0.1 },
        { seller_id: "a", currency_code: "usd", amount: "1.25" },
        { seller_id: "b", currency_code: "usd", amount: 0.2 },
        { seller_id: "b", currency_code: "khr", amount: 4000 },
      ])
    ).toEqual([
      { seller_id: "a", currency_code: "usd", amount: 1.25, count: 1 },
      { seller_id: "b", currency_code: "khr", amount: 4000, count: 1 },
      { seller_id: "b", currency_code: "usd", amount: 0.3, count: 2 },
    ])
  })

  it("rounds a riel total to whole riel", () => {
    expect(
      summarizeBySeller([
        { seller_id: "a", currency_code: "khr", amount: 100.4 },
        { seller_id: "a", currency_code: "khr", amount: 100.4 },
      ])
    ).toEqual([{ seller_id: "a", currency_code: "khr", amount: 201, count: 2 }])
  })
})

describe("next payout date", () => {
  const env = { RESELLER_PAYOUT_DAY: "10" }
  it("is this month's payout day until it passes, then next month's", () => {
    expect(nextPayoutDate(new Date("2026-11-03T12:00:00Z"), env).toISOString()).toEqual("2026-11-10T00:00:00.000Z")
    expect(nextPayoutDate(new Date("2026-11-10T12:00:00Z"), env).toISOString()).toEqual("2026-11-10T00:00:00.000Z")
    expect(nextPayoutDate(new Date("2026-12-11T00:00:00Z"), env).toISOString()).toEqual("2027-01-10T00:00:00.000Z")
  })
})

describe("net payout", () => {
  it("takes open clawbacks off the approved commissions, per seller and currency", () => {
    const lines = netPayoutLines(
      [
        { seller_id: "a", currency_code: "usd", amount: 10 },
        { seller_id: "a", currency_code: "usd", amount: 0.1 },
        { seller_id: "b", currency_code: "usd", amount: 4 },
      ],
      [
        { seller_id: "a", currency_code: "usd", amount: -3.05 },
        { seller_id: "a", currency_code: "khr", amount: -100 },
      ]
    )
    expect(lines).toEqual([
      { seller_id: "a", currency_code: "usd", amount: 10.1, count: 2, adjustment: -3.05, net: 7.05 },
      { seller_id: "b", currency_code: "usd", amount: 4, count: 1, adjustment: 0, net: 4 },
    ])
  })
})

describe("payout phase (F-213)", () => {
  const env = { RESELLER_PAYOUT_DAY: "10" }
  const at = (day: number) => new Date(Date.UTC(2026, 10, day, 2))

  it("runs on the payout day and the two days after, checks on the next, else nothing", () => {
    expect([9, 10, 11, 12, 13, 14].map((d) => payoutPhase(at(d), env))).toEqual([
      "none",
      "run",
      "run",
      "run",
      "check",
      "none",
    ])
  })
})
