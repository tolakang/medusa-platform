import AxeBuilder from "@axe-core/playwright"
import { expect, type Page } from "@playwright/test"

// Known issues, each with its findings-log entry and a fix to come. Only the
// named rule on elements matching the selector is let through; anything new
// still fails (TEST_STRATEGY §3 quarantine rule).
const KNOWN: { rule: string; target: RegExp; finding: string }[] = [
  // Empty: F-117 and F-118 were fixed in the storefronts and portals.
]

// Accessibility check (TEST_STRATEGY §2 L5): fail on serious and critical
// WCAG A/AA issues only; lesser ones are printed.
export async function checkA11y(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()
  const allowed = (rule: string, target: string) =>
    KNOWN.some((k) => k.rule === rule && k.target.test(target))
  const blocking = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({ ...v, nodes: v.nodes.filter((n) => !allowed(v.id, n.target.join(" "))) }))
    .filter((v) => v.nodes.length > 0)
  for (const v of violations) {
    console.log(`[a11y ${where}] ${v.impact} ${v.id}: ${v.help} (${v.nodes.length})`)
  }
  // Each failing element: rule, selector and the start of its HTML, so the
  // fix can be found from the CI log alone.
  expect(
    blocking.flatMap((v) =>
      v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0, 160)}`),
    ),
    `serious/critical accessibility issues on ${where}`,
  ).toEqual([])
}
