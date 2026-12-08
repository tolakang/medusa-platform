import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { lowercaseCashierIdentity } from "../lib/cashier-identity-case"
import { POS_MODULE } from "../modules/pos"
import type PosModuleService from "../modules/pos/service"

// One-time data fix (F-210 residual): lower-cases the sign-in email of every
// cashier whose emailpass identity was created with capitals, so the cashier
// signs in with the lower-case email the invitation holds. Safe to re-run: an
// identity already in lower case is left alone. A cashier with two identities
// (one per case) is listed and left for the owner to settle.
//   cd /app && docker-entrypoint.sh medusa exec ./src/scripts/lowercase-cashier-identities.js
export default async function lowercaseCashierIdentities({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const auth = container.resolve(Modules.AUTH)
  const pos: PosModuleService = container.resolve(POS_MODULE)
  const counts = { fixed: 0, unchanged: 0, conflict: 0 }
  for (const cashier of await pos.listPosCashiers({})) {
    const result = await lowercaseCashierIdentity(auth, cashier)
    counts[result]++
    if (result === "conflict") {
      logger.warn(`Cashier ${cashier.id}: more than one sign-in for ${cashier.email}; settle it by hand.`)
    }
  }
  logger.info(
    `Cashier sign-ins lower-cased: ${counts.fixed}, already fine: ${counts.unchanged}, to settle: ${counts.conflict}.`
  )
}
