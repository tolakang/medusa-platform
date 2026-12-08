import type { IAuthModuleService } from "@medusajs/framework/types"

// F-210 residual: an emailpass identity made with capitals before the core
// `lowercaseAuthEmail` middleware (packages/medusa-core) is stored as typed
// (`Lina@x.com`), but the cashier's invitation holds the lower-cased email and
// sign-in lower-cases what is typed. Such a cashier could not sign in with the
// lower-case text, and the "already accepted" check missed the identity.
// Official extension points only: the auth module's `listProviderIdentities`
// (with `$ilike`, MEDUSA_SKILL §7) and `updateProviderIdentities` (types
// 2.23.1: `{ id, entity_id }`); no core column.

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`)

export type CashierIdentity = {
  id: string
  entity_id: string
  auth_identity?: { app_metadata?: Record<string, unknown> | null } | null
}

// Every emailpass identity whose email equals `email` ignoring case.
export async function identitiesForEmail(auth: IAuthModuleService, email: string) {
  const lower = email.trim().toLowerCase()
  const found = await auth.listProviderIdentities(
    // Module filters accept operators; the DTO type lists plain strings.
    { provider: "emailpass", entity_id: { $ilike: escapeLike(lower) } as unknown as string },
    { relations: ["auth_identity"] }
  )
  // `_` and `%` are wildcards: keep exact case-insensitive matches only.
  return (found as unknown as CashierIdentity[]).filter((p) => p.entity_id.toLowerCase() === lower)
}

// Lower-cases the cashier's capitalised identity so sign-in finds it. Skipped
// when a lower-case identity already exists (two logins: left for the owner) or
// when the identity belongs to another actor. Returns what happened.
export async function lowercaseCashierIdentity(
  auth: IAuthModuleService,
  cashier: { id: string; email: string }
): Promise<"fixed" | "unchanged" | "conflict"> {
  const lower = cashier.email.trim().toLowerCase()
  const identities = await identitiesForEmail(auth, lower)
  const mixed = identities.filter((p) => p.entity_id !== lower)
  if (!mixed.length) {
    return "unchanged"
  }
  if (identities.some((p) => p.entity_id === lower) || mixed.length > 1) {
    return "conflict"
  }
  const [identity] = mixed
  const owner = identity.auth_identity?.app_metadata?.cashier_id
  if (owner && owner !== cashier.id) {
    return "conflict"
  }
  await auth.updateProviderIdentities({ id: identity.id, entity_id: lower })
  return "fixed"
}
