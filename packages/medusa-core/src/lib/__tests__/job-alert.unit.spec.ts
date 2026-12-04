import type { MedusaContainer } from "@medusajs/framework/types"
import { alertOnFailure, jobFailureText } from "../job-alert"
import { TELEGRAM_TEXT_TEMPLATE } from "../telegram/templates"

// Job failure alerts (TASKS P1-28): a failing job tells the staff Telegram
// group once per hour and still throws; a job that works sends nothing.
function fakeContainer(sent: object[], errors: string[], noNotifications = false) {
  return {
    resolve: (key: string) => {
      if (key === "logger") return { error: (m: string) => errors.push(m) }
      if (noNotifications) throw new Error("no module")
      return { createNotifications: async (data: object) => sent.push(data) }
    },
  } as unknown as MedusaContainer
}

describe("job failure alerts", () => {
  it("sends nothing when the job works", async () => {
    const sent: object[] = []
    await alertOnFailure("ok-job", async () => {})(fakeContainer(sent, []))
    expect(sent).toHaveLength(0)
  })

  it("logs, alerts once per hour and rethrows", async () => {
    const sent: object[] = []
    const errors: string[] = []
    const job = alertOnFailure("payouts", async () => {
      throw new Error("database down")
    })
    for (let i = 0; i < 3; i++) await expect(job(fakeContainer(sent, errors))).rejects.toThrow("database down")
    expect(errors).toHaveLength(3)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      to: "staff",
      channel: "telegram",
      template: TELEGRAM_TEXT_TEMPLATE,
      data: { text: jobFailureText("payouts", new Error("database down")) },
    })
  })

  it("still rethrows without a notification module", async () => {
    const job = alertOnFailure("no-telegram", async () => {
      throw new Error("boom")
    })
    await expect(job(fakeContainer([], [], true))).rejects.toThrow("boom")
  })
})
