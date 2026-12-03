import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils"

// How a customer signs in, for the admin's customer page (TASKS P1-26).
// Medusa keeps no link from a customer to its auth identity, so the password
// login is found by its email (emailpass keys the provider identity by the
// email as registered, MEDUSA_SKILL §8) and must point back at this customer
// (app_metadata.customer_id). A registered customer with no password login
// signed up another way: Google, the only other provider these apps use.

export type CustomerAccount = {
  customer_id: string
  email: string
  has_account: boolean
  sign_in: "password" | "google" | null
  auth_identity_id: string | null
  // The password login's email exactly as registered (emailpass entity_id).
  login: string | null
  // true/false for password logins; null when nothing to verify.
  email_verified: boolean | null
}

export async function customerAccount(
  container: MedusaContainer,
  customerId: string
): Promise<CustomerAccount> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "customer",
    fields: ["id", "email", "has_account"],
    filters: { id: customerId },
  })
  const customer = data[0]
  if (!customer) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, `Customer ${customerId} was not found`)
  }
  const email = String(customer.email ?? "")
  const base = { customer_id: customerId, email, has_account: !!customer.has_account }
  if (!customer.has_account || !email) {
    return { ...base, sign_in: null, auth_identity_id: null, login: null, email_verified: null }
  }

  const auth = container.resolve(Modules.AUTH)
  // $ilike also treats "_" and "%" as wildcards, so keep exact matches only.
  const logins = await auth.listProviderIdentities({
    provider: "emailpass",
    entity_id: { $ilike: email },
  } as unknown as Parameters<typeof auth.listProviderIdentities>[0])
  for (const login of logins.filter((l) => l.entity_id.toLowerCase() === email.toLowerCase())) {
    const identity = await auth.retrieveAuthIdentity(login.auth_identity_id!)
    if (identity.app_metadata?.customer_id !== customerId) continue
    const checks = await auth.listAuthVerifications({
      auth_identity_id: identity.id,
      entity_type: "email",
    })
    return {
      ...base,
      sign_in: "password",
      auth_identity_id: identity.id,
      login: login.entity_id,
      email_verified: checks.some((c) => !!c.verified_at),
    }
  }
  return { ...base, sign_in: "google", auth_identity_id: null, login: null, email_verified: null }
}

export async function passwordLogin(container: MedusaContainer, customerId: string) {
  const account = await customerAccount(container, customerId)
  if (account.sign_in !== "password" || !account.auth_identity_id || !account.login) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "This customer signs in without a password.")
  }
  return account as CustomerAccount & { auth_identity_id: string; login: string }
}
