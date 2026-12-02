import type { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { ensureKhmerLocale } from "../lib/khmer-locale"

// Adds Khmer (km-KH) to the Translation Module and the store's languages, for a
// database seeded before 2026-12-02 (new seeds do it themselves). Safe to re-run:
//   cd /app && docker-entrypoint.sh medusa exec ./src/scripts/add-khmer-locale.js
export default async function addKhmerLocale({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const codes = await ensureKhmerLocale(container)
  logger.info(`Store languages: ${codes.join(", ")}`)
}
