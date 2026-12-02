import type { ITranslationModuleService, MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { updateStoresWorkflow } from "@medusajs/medusa/core-flows"

// Khmer for the Translation Module (owner 2026-12-02). Khmer is not among the
// module's default locales (@medusajs/translation 2.23.1 dist/loaders/defaults.js),
// so it is created here (ITranslationModuleService.createLocales, CreateLocaleDTO
// { code, name }). The store then lists English and Khmer
// (UpdateStoreDTO.supported_locales), which is what GET /store/locales returns
// and what the admin offers for translations.
export const KHMER_LOCALE = { code: "km-KH", name: "Khmer (Cambodia)" }
const ENGLISH = "en-US"

/** Idempotent: returns the store's locale codes after the change. */
export async function ensureKhmerLocale(container: MedusaContainer): Promise<string[]> {
  const translation = container.resolve<ITranslationModuleService>(Modules.TRANSLATION)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const existing = await translation.listLocales({ code: KHMER_LOCALE.code })
  if (!existing.length) {
    await translation.createLocales(KHMER_LOCALE)
  }

  const {
    data: [store],
  } = await query.graph({ entity: "store", fields: ["id", "supported_locales.locale_code"] })
  const codes = new Set<string>(
    (store.supported_locales ?? []).map((l) => l?.locale_code as string).filter(Boolean)
  )
  const before = codes.size
  codes.add(ENGLISH)
  codes.add(KHMER_LOCALE.code)
  if (codes.size !== before) {
    await updateStoresWorkflow(container).run({
      input: {
        selector: { id: store.id },
        update: { supported_locales: [...codes].map((locale_code) => ({ locale_code })) },
      },
    })
  }
  return [...codes]
}
