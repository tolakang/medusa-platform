// Per-IP request limits for the customer auth routes (TASKS P1-21). In the
// backend rather than in Traefik: Dokploy regenerates each app's Traefik file
// when its domains change, so a hand-added Traefik limit could silently
// disappear; this one is versioned and tested with the code.
// In memory: the plan runs ONE server replica (BUILD_PLAN §8.1), and a restart
// only resets the counters.

type Window = { count: number; resetAt: number }

const MAX_KEYS = 50_000
// Keys can carry request text (a typed email, a proxy header): they are cut,
// so one request can't store a huge key. Two keys equal in their first
// MAX_KEY_LENGTH characters share a counter, which no real IP or email hits.
const MAX_KEY_LENGTH = 320

const cut = (key: string) => (key.length > MAX_KEY_LENGTH ? key.slice(0, MAX_KEY_LENGTH) : key)

export class FixedWindowLimiter {
  private windows = new Map<string, Window>()

  // Counts one request; false when the key is over `limit` in this window.
  hit(rawKey: string, limit: number, windowMs: number, now = Date.now()) {
    const key = cut(rawKey)
    if (this.windows.size > MAX_KEYS) this.prune(now)
    const current = this.windows.get(key)
    const window = current && current.resetAt > now ? current : { count: 0, resetAt: now + windowMs }
    window.count += 1
    this.windows.set(key, window)
    return {
      allowed: window.count <= limit,
      retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - now) / 1000)),
    }
  }

  // The key's count in its current window, without counting a request.
  peek(rawKey: string, now = Date.now()) {
    const current = this.windows.get(cut(rawKey))
    return current && current.resetAt > now ? { ...current } : undefined
  }

  clear(rawKey: string) {
    this.windows.delete(cut(rawKey))
  }

  // Takes back one counted request that turned out not to count.
  release(rawKey: string, now = Date.now()) {
    const key = cut(rawKey)
    const current = this.windows.get(key)
    if (!current || current.resetAt <= now) return
    if (current.count <= 1) this.windows.delete(key)
    else current.count -= 1
  }

  // Expired windows go first. If live ones alone are still over the cap (many
  // distinct IPs or emails inside one window), the oldest inserted go too, down
  // to 90 % of the cap, so the map can't grow without end.
  private prune(now: number) {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key)
    }
    let excess = this.windows.size - Math.floor(MAX_KEYS * 0.9)
    for (const key of this.windows.keys()) {
      if (excess-- <= 0) break
      this.windows.delete(key)
    }
  }
}
