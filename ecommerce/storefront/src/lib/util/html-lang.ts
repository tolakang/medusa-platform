// The `lang` of the page (WCAG 3.1.1): the language the shopper chose in the
// language selector (cookie `_medusa_locale`, a Medusa locale code such as
// "en-US" or "km"), else English. Anything that isn't a valid language tag
// falls back to English, so a bad cookie can't break the page (F-181).
export function htmlLang(locale: string | null | undefined): string {
  if (!locale) {
    return "en"
  }
  try {
    return new Intl.Locale(locale).baseName
  } catch {
    return "en"
  }
}
