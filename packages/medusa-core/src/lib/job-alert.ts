import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { FixedWindowLimiter } from "./rate-limit"
import { TELEGRAM_TEXT_TEMPLATE } from "./telegram/templates"

// A scheduled job that fails tells the staff Telegram group (TASKS P1-28,
// audit ecommerce/AUDIT-2026-12-04.md #8). One message per job per hour, so a
// job that runs every minute and keeps failing doesn't flood the group. The
// error is still logged and thrown, so Medusa's own job handling is unchanged.
// Apps without a Telegram provider send nothing.

export const JOB_ALERT_EVERY_SECONDS = 60 * 60

const throttle = new FixedWindowLimiter()

export function jobFailureText(job: string, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return `Scheduled job failed: ${job}\n${message.slice(0, 300)}\nSee the worker logs.`
}

export function alertOnFailure(
  job: string,
  run: (container: MedusaContainer) => Promise<void>
): (container: MedusaContainer) => Promise<void> {
  return async function (container: MedusaContainer) {
    try {
      await run(container)
    } catch (error) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .error(`Scheduled job ${job} failed: ${error instanceof Error ? error.message : String(error)}`)
      const { allowed } = throttle.hit(`job:${job}`, 1, JOB_ALERT_EVERY_SECONDS * 1000)
      if (allowed) {
        try {
          await container.resolve(Modules.NOTIFICATION).createNotifications({
            to: "staff",
            channel: "telegram",
            template: TELEGRAM_TEXT_TEMPLATE,
            data: { text: jobFailureText(job, error) },
          })
        } catch {
          // No notification module or Telegram provider, or Telegram is down.
        }
      }
      throw error
    }
  }
}
