// F-190: with Redis the event bus retries a failed subscriber. Without
// `jobOptions.attempts` the module defaults to one attempt, and the vendor
// split of a paid order (order.placed) was lost on a single failure.
type Module = { resolve: string; options?: { jobOptions?: { attempts?: number; backoff?: unknown } } }
// defineConfig turns the modules array into an object keyed by module.
type Config = { modules: Record<string, Module> | Module[] }
const bus = (c: Config) => Object.values(c.modules).find((m) => m.resolve === "@medusajs/medusa/event-bus-redis")

function load(redisUrl: string | undefined) {
  const saved = { ...process.env }
  if (redisUrl === undefined) delete process.env.REDIS_URL
  else process.env.REDIS_URL = redisUrl
  let config: Config | undefined
  jest.isolateModules(() => {
    config = require("../../medusa-config") as Config
  })
  process.env = saved
  return config!
}

describe("medusa-config event bus", () => {
  it("retries failed subscribers when Redis is configured", () => {
    const found = bus(load("redis://localhost:6379"))
    expect(found?.options?.jobOptions?.attempts).toBeGreaterThan(1)
    expect(found?.options?.jobOptions?.backoff).toBeTruthy()
  })

  it("has no Redis event bus without REDIS_URL", () => {
    expect(bus(load(undefined))?.options).toBeUndefined()
  })
})
