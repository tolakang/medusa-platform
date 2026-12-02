import { expect, test } from "@playwright/test"

// Admin dashboard journeys shared by the backends with the Cambodian
// address widgets (TASKS T-06). The dashboard is served by the backend
// (ADMIN_URL, http://backend:9000/app); the admin user is created by
// scripts/test/lib/stack.sh and passed in by scripts/test/e2e.sh.
// Accessibility is not checked here: the dashboard is Medusa's own UI.
export function adminJourneys() {
  test("@smoke admin signs in and sees the Cambodian address on a stock location", async ({
    page,
  }) => {
    const admin = process.env.ADMIN_URL ?? "http://backend:9000"
    await page.goto(`${admin}/app/login`)
    await page.locator('input[name="email"]').fill(process.env.ADMIN_EMAIL ?? "")
    await page.locator('input[name="password"]').fill(process.env.ADMIN_PASSWORD ?? "")
    await page.getByRole("button", { name: "Continue with Email" }).click()
    await expect(page).not.toHaveURL(/\/login/)

    // Widget zone location.details.side (backend/src/admin/widgets/location-kh-address.tsx).
    await page.goto(`${admin}/app/settings/locations`)
    // The locations list is a table; a row opens the location (seeded "Phnom Penh").
    await page.getByRole("row").filter({ hasText: "Phnom Penh, Cambodia" }).first().click()
    await expect(page).toHaveURL(/\/settings\/locations\/sloc_/)
    await expect(page.getByText("Cambodian address").first()).toBeVisible()
  })
}
