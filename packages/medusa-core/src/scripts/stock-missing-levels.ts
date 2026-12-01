import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import { stockAllLocations } from "./stock-all-locations"

// One-time fix for "Inventory level … not found" at fulfillment: gives every
// inventory item a level at every stock location where it has none (for
// example a new Phnom Penh location). Existing levels are left alone, so
// re-running changes nothing. Args are positional (MEDUSA_SKILL §CLI):
//   cd /app && docker-entrypoint.sh medusa exec ./src/scripts/stock-missing-levels.js [quantity]
// quantity defaults to 0: the level exists, stock is then set in the admin.
export default async function stockMissingLevels({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const quantity = Number(args[0] ?? 0)
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new MedusaError(
      MedusaError.Types.INVALID_ARGUMENT,
      "Usage: medusa exec ./src/scripts/stock-missing-levels.js [quantity >= 0]"
    )
  }
  const added = await stockAllLocations(container, quantity)
  logger.info(`Added ${added} missing inventory level(s) with quantity ${quantity}.`)
}
