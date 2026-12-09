// F-262: the Caching Module keeps a store product list for an hour, and an empty
// list is cached without tags, so no event clears it (a product page opened before
// the vendor's product was approved stayed "not found"). With Redis the module's
// `ttl` is short (the module option, caching/dist/services/cache-module.js).
type Module = { resolve: string; options?: { ttl?: number } }
// defineConfig turns the modules array into an object keyed by module.
type Config = { modules: Record<string, Module> | Module[] }
const caching = (c: Config) => Object.values(c.modules).find((m) => m.resolve === "@medusajs/medusa/caching")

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

describe("medusa-config caching", () => {
  it("keeps cached store lists for at most two minutes when Redis is configured", () => {
    const ttl = caching(load("redis://localhost:6379"))?.options?.ttl
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(120)
  })
})
