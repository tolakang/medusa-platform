import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import { createDefaultsWorkflow } from "@medusajs/medusa/core-flows"
import addKhmerLocale from "../../src/scripts/add-khmer-locale"

// Khmer in the Translation Module (owner 2026-12-02, F-111): the script adds
// km-KH (not a default locale) and lists it with English on the store, so
// GET /store/locales offers both; a re-run changes nothing.
jest.setTimeout(120 * 1000)

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("Khmer locale", () => {
      it("adds km-KH next to en-US and is safe to re-run", async () => {
        const container = getContainer()
        await createDefaultsWorkflow(container).run()

        await addKhmerLocale({ container, args: [] } as any)
        await addKhmerLocale({ container, args: [] } as any)

        const khmer = await container.resolve(Modules.TRANSLATION).listLocales({ code: "km-KH" })
        expect(khmer).toHaveLength(1)
        expect(khmer[0].name).toEqual("Khmer (Cambodia)")

        const key = await container.resolve(Modules.API_KEY).createApiKeys({
          title: "Store",
          type: "publishable",
          created_by: "test",
        })
        const { data } = await api.get("/store/locales", {
          headers: { "x-publishable-api-key": key.token },
        })
        expect(data.locales.map((l: { code: string }) => l.code).sort()).toEqual(["en-US", "km-KH"])
      })
    })
  },
})
