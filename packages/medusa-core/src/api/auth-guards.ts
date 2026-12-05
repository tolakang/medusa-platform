import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils"
import { captchaConfig, verifyCaptcha, type CaptchaAction } from "../lib/captcha"
import { FixedWindowLimiter } from "../lib/rate-limit"
import { safeEqual } from "../lib/safe-equal"
import { TELEGRAM_TEXT_TEMPLATE } from "../lib/telegram/templates"
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./store/customers/me/password/validators"

// Checks in front of Medusa's own auth routes (owner, 2026-10-06; registered
// in middlewares.ts, which runs project middlewares after the core ones).

export const PASSWORD_TOO_SHORT_MESSAGE = `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`
export const PASSWORD_TOO_LONG_MESSAGE = `Use at most ${MAX_PASSWORD_LENGTH} characters for your password.`

// Customer sign-up and password reset (`/auth/customer/emailpass/register`,
// `/auth/customer/emailpass/update`): Medusa sets no minimum length.
export function requireStrongPassword(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) {
  const password = (req.body as { password?: unknown } | undefined)?.password
  if (typeof password === "string" && password.length < MIN_PASSWORD_LENGTH) {
    return next(new MedusaError(MedusaError.Types.INVALID_DATA, PASSWORD_TOO_SHORT_MESSAGE))
  }
  if (typeof password === "string" && password.length > MAX_PASSWORD_LENGTH) {
    return next(new MedusaError(MedusaError.Types.INVALID_DATA, PASSWORD_TOO_LONG_MESSAGE))
  }
  next()
}

// At most one verification email per address per RESEND_WINDOW_SECONDS
// (`POST /auth/verification/request`). Every sign-in of an unverified account
// asks for one, so without this repeated tries flood the inbox. Uses the Auth
// Module's own record of requests (`listAuthVerifications`, `requested_at`).
export const RESEND_WINDOW_SECONDS = 120
export const RESEND_TOO_SOON_MESSAGE =
  "We just sent a verification link to this email. Check your inbox and spam folder, or try again in 2 minutes."

export async function limitVerificationEmails(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  const body = (req.body ?? {}) as { entity_id?: unknown; entity_type?: unknown }
  if (body.entity_type !== "email" || typeof body.entity_id !== "string") {
    return next()
  }
  try {
    const auth = req.scope.resolve(Modules.AUTH)
    const [latest] = await auth.listAuthVerifications(
      { entity_id: body.entity_id },
      { order: { requested_at: "DESC" }, take: 1 }
    )
    const last = latest?.requested_at ? new Date(latest.requested_at).getTime() : 0
    if (Date.now() - last < RESEND_WINDOW_SECONDS * 1000) {
      return res.status(429).json({ type: "too_many_requests", message: RESEND_TOO_SOON_MESSAGE })
    }
  } catch (e) {
    return next(e)
  }
  next()
}

// CAPTCHA (owner, 2026-10-06; TASKS P1-21) on customer sign-in, sign-up and
// forgot password. The storefront sends the token in the
// `x-captcha-token` header or as `captcha_token` in the body. Off when
// CAPTCHA_PROVIDER is empty (src/lib/captcha.ts).
export const CAPTCHA_FAILED_MESSAGE =
  "Please complete the security check and try again."

export function requireCaptcha(action: CaptchaAction) {
  return async function captchaMiddleware(
    req: MedusaRequest,
    _res: MedusaResponse,
    next: MedusaNextFunction
  ) {
    let config
    try {
      config = captchaConfig()
    } catch (e) {
      return next(e)
    }
    if (!config) {
      return next()
    }
    const header = req.headers["x-captcha-token"]
    const body = (req.body ?? {}) as { captcha_token?: unknown }
    const token =
      (typeof header === "string" && header) ||
      (typeof body.captcha_token === "string" ? body.captcha_token : "")
    const result = await verifyCaptcha(config, token, action)
    if (!result.ok) {
      req.scope
        .resolve(ContainerRegistrationKeys.LOGGER)
        .info(`CAPTCHA refused (${action}): ${result.reason}`)
      return next(new MedusaError(MedusaError.Types.INVALID_DATA, CAPTCHA_FAILED_MESSAGE))
    }
    next()
  }
}

// Per-IP limits on customer auth (TASKS P1-21): slows password guessing,
// mass sign-ups and email bombing. 429 with Retry-After.
// Which IP: the storefront's server makes the customer sign-in calls, so the
// backend sees the storefront, not the shopper. The storefront forwards the
// shopper's IP in SHOPPER_IP_HEADER together with the shared secret
// SHOPPER_IP_SECRET (Dokploy env on both apps); without the right secret the
// header is ignored, so callers can't pick their own IP. Otherwise `req.ip`
// (Medusa sets Express `trust proxy` to 1, so behind Traefik this is the
// caller), or the header named in CLIENT_IP_HEADER when another proxy sits in
// front (e.g. `cf-connecting-ip` behind Cloudflare).
const limiter = new FixedWindowLimiter()

export const SHOPPER_IP_HEADER = "x-shopper-ip"
export const SHOPPER_IP_SECRET_HEADER = "x-shopper-ip-secret"
const IP_PATTERN = /^[0-9a-fA-F:.]{2,45}$/

export const TOO_MANY_ATTEMPTS_MESSAGE = (seconds: number) =>
  `Too many attempts. Please wait ${seconds >= 60 ? `${Math.ceil(seconds / 60)} minute${seconds >= 120 ? "s" : ""}` : `${seconds} seconds`} and try again.`

function firstHeader(req: MedusaRequest, name: string): string | undefined {
  const value = req.headers[name]
  return (Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim()
}

export function clientIp(req: MedusaRequest, env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.SHOPPER_IP_SECRET?.trim()
  if (secret && safeEqual(req.headers[SHOPPER_IP_SECRET_HEADER], secret)) {
    const shopper = firstHeader(req, SHOPPER_IP_HEADER)
    if (shopper && IP_PATTERN.test(shopper)) {
      return shopper
    }
  }
  const headerName = env.CLIENT_IP_HEADER?.trim().toLowerCase()
  const fromHeader = headerName ? firstHeader(req, headerName) : undefined
  return fromHeader || req.ip || req.socket?.remoteAddress || "unknown"
}

// Attack alerts (owner, 2026-12-03; TASKS P1-25): when a per-IP limit or an
// account lockout refuses a request, the staff Telegram group hears about it,
// at most once per IP or account every ALERT_EVERY_SECONDS, so an attack
// sends a few messages, not thousands. Sent in the background: the refusal
// never waits for Telegram. An app without a Telegram provider (wholesale)
// sends nothing.
export const ALERT_EVERY_SECONDS = 30 * 60
const alertThrottle = new FixedWindowLimiter()

// The account key is "<actor>:<email as typed>", and the typed email is chosen
// by whoever fails to sign in ten times, so it must not be able to write its
// own lines into the staff chat (audit ecommerce-A EA5, F-137): an account
// shows only when it looks like an email (no spaces, one @), cut to 80
// characters; anything else is named "not an email address". The IP key is
// checked by IP_PATTERN already; the route is ours.
const SAFE_EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/
const MAX_SHOWN = 80

export function safeAlertKey(kind: "ip" | "account", key: string): string {
  if (kind === "ip") return key.slice(0, MAX_SHOWN)
  const split = key.indexOf(":")
  const actor = key.slice(0, split).replace(/[^\w-]/g, "").slice(0, 20)
  const email = key.slice(split + 1)
  const shown = SAFE_EMAIL.test(email) ? email.slice(0, MAX_SHOWN) : "(not an email address)"
  return `${actor}:${shown}`
}

export function attackAlertText(kind: "ip" | "account", detail: { key: string; route: string; limit: number }) {
  const key = safeAlertKey(kind, detail.key)
  const route = detail.route.replace(/\s+/g, " ").slice(0, MAX_SHOWN)
  return kind === "ip"
    ? `⚠️ Too many sign-in attempts from one IP\nIP: ${key}\nRoute: ${route}\nLimit: ${detail.limit} a minute; this IP waits now.\nIf it goes on, block the IP at the proxy.`
    : `🔒 Account locked after ${detail.limit} wrong passwords\nAccount: ${key}\nRoute: ${route}\nLocked for 15 minutes. If it isn't the owner, they may need a password reset.`
}

export function alertStaff(
  req: Pick<MedusaRequest, "scope" | "path">,
  kind: "ip" | "account",
  detail: { key: string; route: string; limit: number }
) {
  const { allowed } = alertThrottle.hit(`${kind}:${detail.key}`, 1, ALERT_EVERY_SECONDS * 1000)
  if (!allowed) return
  let notification: { createNotifications: (data: object) => Promise<unknown> }
  try {
    notification = req.scope.resolve(Modules.NOTIFICATION)
  } catch {
    return
  }
  const log = (level: "info" | "warn", message: string) => {
    try {
      const logger = req.scope.resolve(ContainerRegistrationKeys.LOGGER) as unknown as Record<string, unknown>
      if (typeof logger?.[level] === "function") (logger[level] as (m: string) => void)(message)
    } catch {
      // No logger: nothing to do.
    }
  }
  // The outcome is logged (owner, 2026-12-04: no alert on staging and nothing
  // in the logs), so a missing provider or a Telegram error is visible.
  notification
    .createNotifications({
      to: "staff",
      channel: "telegram",
      template: TELEGRAM_TEXT_TEMPLATE,
      data: { text: attackAlertText(kind, detail) },
    })
    .then((created) => {
      const status = (created as { status?: string; provider_id?: string } | undefined) ?? {}
      log("info", `Attack alert (${kind}) sent to the staff Telegram: provider ${status.provider_id ?? "?"}, status ${status.status ?? "?"}`)
    })
    .catch((error: unknown) => {
      // No Telegram provider, or Telegram is down: the refusal still stands.
      log("warn", `Attack alert (${kind}) not sent to Telegram: ${error instanceof Error ? error.message : String(error)}`)
    })
}

export function limitPerIp(name: string, limit: number, windowSeconds: number) {
  return function perIpLimit(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
    const { allowed, retryAfterSeconds } = limiter.hit(
      `${name}:${clientIp(req)}`,
      limit,
      windowSeconds * 1000
    )
    if (!allowed) {
      alertStaff(req, "ip", { key: clientIp(req), route: req.path ?? name, limit })
      res.setHeader("Retry-After", String(retryAfterSeconds))
      return res
        .status(429)
        .json({ type: "too_many_requests", message: TOO_MANY_ATTEMPTS_MESSAGE(retryAfterSeconds) })
    }
    next()
  }
}

// Requests per IP per minute (generous for people, slow for scripts).
export const AUTH_LIMITS = {
  login: 20,
  signup: 10,
  password_reset: 10,
  verification: 10,
  password_change: 10,
} as const

// Per-account lockout (owner, 2026-12-03): the per-IP limit can't stop one
// account being guessed from many IPs. After SIGN_IN_LOCKOUT.failures wrong
// passwords for one email (any IP) within the window, that email's sign-in
// answers 429 until the window ends, even with the right password. A right
// password before that clears the count. Trade-off: someone can lock a
// customer out for up to 15 minutes by guessing; the per-IP limit and CAPTCHA
// slow that down, and password reset still works. Keyed by actor type, so a
// vendor and a customer with the same email are counted apart. In memory like
// the per-IP limits (one server replica, BUILD_PLAN §8.1).
export const SIGN_IN_LOCKOUT = { failures: 10, windowSeconds: 15 * 60 } as const
export const ACCOUNT_LOCKED_MESSAGE = (seconds: number) =>
  `Too many wrong passwords for this account. Please wait ${Math.max(1, Math.ceil(seconds / 60))} minute${seconds > 60 ? "s" : ""}, or reset your password.`

const failedSignIns = new FixedWindowLimiter()

export function lockAfterFailedSignIns(
  actor: string,
  options: { failures: number; windowSeconds: number } = SIGN_IN_LOCKOUT
) {
  return function signInLockout(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
    const email = (req.body as { email?: unknown } | undefined)?.email
    if (typeof email !== "string" || !email.trim()) {
      return next()
    }
    const key = `${actor}:${email.trim().toLowerCase()}`
    const now = Date.now()
    const state = failedSignIns.peek(key, now)
    if (state && state.count >= options.failures) {
      const seconds = Math.max(1, Math.ceil((state.resetAt - now) / 1000))
      res.setHeader("Retry-After", String(seconds))
      return res.status(429).json({ type: "too_many_requests", message: ACCOUNT_LOCKED_MESSAGE(seconds) })
    }
    // The attempt is counted on arrival, not when the answer is written: a
    // burst of parallel guesses all arrive before the first 401 does, so
    // counting at the finish would let the whole burst past the lockout
    // (audit A3, F-123). A right password clears the count, a 401 keeps it, and
    // any other answer (400, 5xx) takes the attempt back.
    failedSignIns.hit(key, options.failures, options.windowSeconds * 1000, now)
    let settled = false
    const settle = () => {
      if (settled) return
      settled = true
      if (res.statusCode === 401) {
        const after = failedSignIns.peek(key)
        if (after && after.count === options.failures) {
          alertStaff(req, "account", { key, route: req.path ?? actor, limit: options.failures })
        }
      } else if (res.statusCode >= 200 && res.statusCode < 300) {
        failedSignIns.clear(key)
      } else {
        failedSignIns.release(key)
      }
    }
    // A caller that hangs up before the answer keeps its attempt counted: the
    // server still checks that password, so hanging up must not be free.
    res.on("finish", settle)
    next()
  }
}

// The same lockout for a password typed while signed in (audit ecommerce-A
// EA6a, F-137): changing the password checks the current one by calling the
// Auth Module directly, so it never passed `lockAfterFailedSignIns`, and a
// stolen session could guess the password from many IPs with no lockout and no
// alert. The attempt counts in the same window as sign-in (same key: actor and
// login email), is counted on arrival like there, and a locked account is
// refused before the password is checked. `settle("wrong")` keeps the count (and
// alerts staff at the limit), "success" clears it, "error" takes the attempt back.
export function startPasswordAttempt(
  actor: string,
  email: string,
  options: { failures: number; windowSeconds: number } = SIGN_IN_LOCKOUT
): {
  lockedSeconds: number
  settle: (outcome: "wrong" | "success" | "error", scope?: Pick<MedusaRequest, "scope" | "path">) => void
} {
  const key = `${actor}:${email.trim().toLowerCase()}`
  const now = Date.now()
  const state = failedSignIns.peek(key, now)
  if (state && state.count >= options.failures) {
    return { lockedSeconds: Math.max(1, Math.ceil((state.resetAt - now) / 1000)), settle: () => {} }
  }
  failedSignIns.hit(key, options.failures, options.windowSeconds * 1000, now)
  let settled = false
  return {
    lockedSeconds: 0,
    settle(outcome, scope) {
      if (settled) return
      settled = true
      if (outcome === "success") {
        failedSignIns.clear(key)
      } else if (outcome === "error") {
        failedSignIns.release(key)
      } else {
        const after = failedSignIns.peek(key)
        if (scope && after && after.count === options.failures) {
          alertStaff(scope, "account", { key, route: scope.path ?? actor, limit: options.failures })
        }
      }
    },
  }
}

// Per-IP limits on Google sign-in (TASKS P1-20): each start stores a sign-in
// state on the server, so scripts must not call it without end. Same budget
// as password sign-in. Spread into an app's middlewares routes.
export function googleSignInRoutes() {
  return [
    {
      method: ["POST"] as ("POST" | "GET")[],
      matcher: "/auth/customer/google",
      middlewares: [limitPerIp("google_login", AUTH_LIMITS.login, 60)],
    },
    {
      method: ["GET", "POST"] as ("POST" | "GET")[],
      matcher: "/auth/customer/google/callback",
      middlewares: [limitPerIp("google_callback", AUTH_LIMITS.login, 60)],
    },
  ]
}
