import AxeBuilder from "@axe-core/playwright"
import { expect, type Page } from "@playwright/test"

// Known issues, each with its findings-log entry and a fix to come. Only the
// named rule on elements matching the selector is let through; anything new
// still fails (TEST_STRATEGY §3 quarantine rule).
const KNOWN: { rule: string; target: RegExp; finding: string }[] = [
  // Starter cart dropdown: the "Cart (n)" link sits inside the popover button.
  { rule: "nested-interactive", target: /^#headlessui-popover-button-/, finding: "TASKS F-117" },
  // Starter's blue action text (e.g. "Add Promotion Code") on white.
  { rule: "color-contrast", target: /^\.text-ui-fg-interactive$/, finding: "TASKS F-117" },
  // Product thumbnail link in the cart / checkout summary has no text.
  { rule: "link-name", target: /^\.w-16$/, finding: "TASKS F-117" },
  // Checkout country <select> has no label.
  { rule: "select-name", target: /^select$/, finding: "TASKS F-117" },
]

// Accessibility check (TEST_STRATEGY §2 L5): fail on serious and critical
// WCAG A/AA issues only; lesser ones are printed. `knownRules` lets a whole
// rule through for one storefront whose starter has it on many unnamed
// elements, and `known` adds rule + selector pairs for one storefront (each
// use names its finding, e.g. wholesale F-118).
export async function checkA11y(
  page: Page,
  where: string,
  {
    knownRules = [],
    known = [],
  }: { knownRules?: string[]; known?: { rule: string; target: RegExp }[] } = {},
) {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()
  const allowed = (rule: string, target: string) =>
    knownRules.includes(rule) ||
    [...KNOWN, ...known].some((k) => k.rule === rule && k.target.test(target))
  const blocking = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({ ...v, nodes: v.nodes.filter((n) => !allowed(v.id, n.target.join(" "))) }))
    .filter((v) => v.nodes.length > 0)
  for (const v of violations) {
    console.log(`[a11y ${where}] ${v.impact} ${v.id}: ${v.help} (${v.nodes.length})`)
  }
  expect(
    blocking.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0]?.target.join(" ")}`),
    `serious/critical accessibility issues on ${where}`,
  ).toEqual([])
}
