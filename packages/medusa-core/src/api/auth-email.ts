import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"

// One email, one sign-in identity (F-210, audit RA3). Medusa's emailpass
// provider stores the identity as `entity_id: email` exactly as typed
// (@medusajs/auth-emailpass 2.23.1, `register`/`authenticate`), so `Lina@x.com`
// and `lina@x.com` are two identities. Invited actors (seller, cashier,
// provider) are matched to their invitation by the lower-cased email, so a
// second identity written in another case could claim the same invitation.
//
// - Register: the email is lower-cased, so a new identity is always lower case.
// - Sign-in, reset: the email as typed is kept when an identity with exactly
//   that text exists (accounts registered before this check, with capitals),
//   otherwise it is lower-cased to find the lower-case identity.
// `entity_id` is the field of `POST /auth/verification/request`. Put it first in the route's list, before the lockout and the rate limit
// read the email, and register it on the actor's routes (see the apps'
// middlewares.ts). Medusa's own body validation runs before project
// middlewares, so `validatedBody` is changed as well as `body`.

type EmailBody = { email?: unknown; identifier?: unknown; entity_id?: unknown } & Record<string, unknown>

async function identityExists(req: MedusaRequest, email: string) {
  const auth = req.scope.resolve(Modules.AUTH)
  const found = await auth.listProviderIdentities(
    { provider: "emailpass", entity_id: email },
    { select: ["id"], take: 1 }
  )
  return found.length > 0
}

export async function lowercaseAuthEmail(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction
) {
  try {
    const isRegister = (req.originalUrl ?? req.url).split("?")[0].replace(/\/+$/, "").endsWith("/register")
    const bodies = [req.body, (req as { validatedBody?: unknown }).validatedBody].filter(
      (body): body is EmailBody => !!body && typeof body === "object"
    )
    for (const key of ["email", "identifier", "entity_id"] as const) {
      const typed = bodies.map((body) => body[key]).find((value) => typeof value === "string") as
        | string
        | undefined
      if (!typed) {
        continue
      }
      const lower = typed.trim().toLowerCase()
      if (lower === typed) {
        continue
      }
      // Sign-in and reset keep a capitalised identity that already exists.
      if (!isRegister && (await identityExists(req, typed))) {
        continue
      }
      for (const body of bodies) {
        if (typeof body[key] === "string") {
          body[key] = lower
        }
      }
    }
    next()
  } catch (error) {
    next(error)
  }
}
