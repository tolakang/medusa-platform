import { expect, type Page } from "@playwright/test"

// A page must not scroll sideways (F-183): on a phone, a row of buttons that
// doesn't wrap pushes the page wider than the screen. Checked on the phone
// project and the desktop project alike; the page's own width is what counts.
export async function expectNoHorizontalScroll(page: Page, where: string) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  // One pixel of rounding is allowed.
  expect(scrollWidth, `${where}: page is ${scrollWidth}px wide in a ${clientWidth}px window`).toBeLessThanOrEqual(clientWidth + 1)
}
