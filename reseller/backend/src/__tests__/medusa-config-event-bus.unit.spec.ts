// The event bus retries a failed subscriber (F-217, RA1). Without jobOptions
// Medusa's Redis bus makes one attempt and a lost commission is never retried.
type Mod = { resolve: string; options?: { jobOptions?: { attempts?: number } } }

describe("medusa-config event bus", () => {
  it("retries failed subscribers with a growing pause", () => {
    process.env.REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379"
    let config: { modules: Record<string, Mod> | Mod[] } | undefined
    jest.isolateModules(() => {
      config = require("../../medusa-config") as { modules: Record<string, Mod> | Mod[] }
    })
    const mods = Object.values(config!.modules) as Mod[]
    const bus = mods.find((m) => m.resolve === "@medusajs/medusa/event-bus-redis")
    expect(bus?.options?.jobOptions).toEqual({
      attempts: 5,
      backoff: { type: "exponential", delay: 2000 },
    })
  })
})
