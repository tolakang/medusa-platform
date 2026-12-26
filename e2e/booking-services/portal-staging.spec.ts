import { expect, test, type Page } from "@playwright/test"
import { checkA11y } from "../a11y"
import { expectNoHorizontalScroll } from "../lib/layout"
import { API, PORTAL, PASSWORD, acceptInvite, adminGet, adminPost, uniqueEmail } from "../lib/portal"
import { onlyStagingLocal, waitForMail } from "../lib/staging-local"

// The provider portal on the local staging (runbook Step 5b): an invited staff
// member for Sophea confirms the email from Mailpit, signs in, books and cancels
// a walk-in, opens every page, and cannot reach what is not theirs. The
// emailed link needs Mailpit, so this file runs on the staging only.
test.beforeEach(() => onlyStagingLocal())

const linkIn = (html: string, part: string) =>
  new RegExp(`href="([^"]*${part}[^"]*)"`).exec(html)?.[1]?.replace(/&amp;/g, "&")

// A calendar of its own for every test (a calendar takes one staff invitation, so
// Sophea can't be invited twice), open every day 09:00 to 17:00 Phnom Penh time.
async function inviteStaff(request: Parameters<typeof adminGet>[0]) {
  const { resource } = await adminPost(request, "/admin/booking/resources", {
    name: `E2E Calendar ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    type: "staff",
    timezone: "Asia/Phnom_Penh",
    schedules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_time: "09:00", end_time: "17:00" })),
  })
  const email = uniqueEmail("staff")
  const { provider } = await adminPost(request, "/admin/booking/providers", { name: `E2E Staff ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, email, resource_id: resource.id })
  return { email, code: provider.invite_code as string, resourceId: resource.id as string }
}

async function acceptAndConfirm(page: Page, request: Parameters<typeof adminGet>[0], who: { email: string; code: string }) {
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("tab", { name: "I have an invite code" }).click()
  await acceptInvite(page, who.email, who.code)
  await expect(page.getByText(`We emailed a link to ${who.email}`)).toBeVisible({ timeout: 30_000 })
  const mail = await waitForMail(request, who.email)
  const link = linkIn(mail.html, "verify-account")
  expect(link, "a confirmation link").toBeTruthy()
  expect(new URL(link!).origin, "the link points at the portal").toBe(new URL(PORTAL).origin)
  await page.goto(link!)
  // The page confirms in the browser: wait for it before leaving.
  await expect(page.getByText("Your email is confirmed.")).toBeVisible({ timeout: 30_000 })
}

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto(`${PORTAL}/login`)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('button[type="submit"]').click()
}

test("a staff member confirms the email from the link, signs in, books a walk-in and cancels it", async ({ page, request }) => {
  const who = await inviteStaff(request)
  await acceptAndConfirm(page, request, who)
  await signIn(page, who.email)
  await expect(page.getByRole("heading", { name: "Walk-in booking" })).toBeVisible({ timeout: 30_000 })
  await expect(page).toHaveTitle(/.+/)
  await checkA11y(page, "provider calendar")
  await expectNoHorizontalScroll(page, "provider calendar")

  // Yesterday is refused whatever the time of day, and the form keeps what was typed (F-267).
  const name = page.getByLabel("Name (optional)")
  const book = page.getByRole("button", { name: "Book walk-in" })
  await page.getByRole("link", { name: "Previous" }).click()
  await expect(page).toHaveURL(/date=/)
  await name.fill("Portal Walk-in")
  await page.getByLabel("Notes (optional)").fill("Window seat")
  await book.click()
  await expect(page.getByText("This time has already passed.")).toBeVisible({ timeout: 30_000 })
  await expect(name).toHaveValue("Portal Walk-in")
  await expect(page.getByLabel("Notes (optional)")).toHaveValue("Window seat")

  // Tomorrow at 09:00 (the form's default) is always ahead and open: booked, the
  // form is empty for the next customer, then the booking is cancelled.
  const yesterday = page.url()
  await page.getByRole("link", { name: "Next" }).click()
  await expect(page).not.toHaveURL(yesterday)
  const today = page.url()
  await page.getByRole("link", { name: "Next" }).click()
  await expect(page).not.toHaveURL(today)
  await name.fill("Portal Walk-in")
  await book.click()
  const row = page.getByRole("listitem").filter({ hasText: "Portal Walk-in" })
  await expect(row).toContainText("Confirmed", { timeout: 30_000 })
  await expect(name).toHaveValue("")
  await row.getByRole("button", { name: "Cancel" }).click()
  await row.getByRole("button", { name: "Yes, cancel" }).click()
  // A cancelled booking stays on the day, marked, with nothing left to press.
  await expect(row).toContainText("Cancelled", { timeout: 30_000 })
  await expect(row.getByRole("button")).toHaveCount(0)
})

test("every portal page opens for a signed-in staff member, passes the scan and fits the screen", async ({ page, request }) => {
  const who = await inviteStaff(request)
  await acceptAndConfirm(page, request, who)
  await signIn(page, who.email)
  await expect(page.getByRole("heading", { name: "Walk-in booking" })).toBeVisible({ timeout: 30_000 })
  for (const path of ["/", "/profile"]) {
    const res = await page.goto(`${PORTAL}${path}`)
    expect(res?.status(), path).toBeLessThan(400)
    await expect(page.locator("h1, h2").first(), path).toBeVisible()
    await expect(page).toHaveTitle(/.+/)
    await checkA11y(page, `portal ${path}`)
    await expectNoHorizontalScroll(page, `portal ${path}`)
  }
})

test("the portal sends a signed-out visitor to sign in, and sign-out ends the session", async ({ page, request }) => {
  for (const path of ["/", "/hours", "/services", "/earnings", "/profile"]) {
    await page.goto(`${PORTAL}${path}`)
    await expect(page, path).toHaveURL(/\/login/)
  }
  const who = await inviteStaff(request)
  await acceptAndConfirm(page, request, who)
  await signIn(page, who.email)
  await expect(page.getByRole("heading", { name: "Walk-in booking" })).toBeVisible({ timeout: 30_000 })
  const cookie = (await page.context().cookies()).find((c) => c.name.includes("provider") || c.httpOnly)
  expect(cookie, "a session cookie").toBeTruthy()
  expect(cookie!.secure).toBe(true)
  expect(cookie!.httpOnly).toBe(true)
  await page.getByRole("button", { name: /Sign out|Log out/ }).click()
  await expect(page).toHaveURL(/\/login/)
  await page.goto(`${PORTAL}/hours`)
  await expect(page).toHaveURL(/\/login/)
})

test("the sign-in form refuses a wrong password, and a forgotten password sends an email to the portal", async ({ page, request }) => {
  const who = await inviteStaff(request)
  await acceptAndConfirm(page, request, who)
  await signIn(page, who.email, "not-the-password-1")
  await expect(page.getByText("Wrong email or password.")).toBeVisible()
  await checkA11y(page, "portal wrong password")
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("button", { name: "Forgot password?" }).click()
  await page.locator('input[name="email"]').fill(who.email)
  await page.locator('button[type="submit"]').click()
  // The newest mail to this address is first the confirmation, then the reset: wait for the reset link.
  let link: string | undefined
  for (let i = 0; i < 60 && !link; i++) {
    link = linkIn((await waitForMail(request, who.email, 5)).html, "reset-password")
    if (!link) await new Promise((r) => setTimeout(r, 500))
  }
  expect(link, "a reset link").toBeTruthy()
  expect(new URL(link!).origin).toBe(new URL(PORTAL).origin)
})

test("a staff member's token reaches only their own calendar", async ({ page, request }) => {
  const sophea = await inviteStaff(request)
  const vannak = await inviteStaff(request)
  // The portal's own steps for both (invite code, email link), then their tokens from the API.
  await acceptAndConfirm(page, request, sophea)
  await page.context().clearCookies()
  await acceptAndConfirm(page, request, vannak)
  const token = async (who: { email: string }) => {
    const res = await request.post(`${API}/auth/provider/emailpass`, { data: { email: who.email, password: PASSWORD } })
    expect(res.ok(), `sign-in: ${res.status()} ${await res.text()}`).toBeTruthy()
    return (await res.json()).token as string
  }
  const ts = await token(sophea)
  // A booking on Vannak's calendar, made by the admin.
  const day = new Date(Date.now() + 9 * 86_400_000)
  day.setUTCHours(3, 0, 0, 0)
  const walk = await adminPost(request, "/admin/booking/bookings", {
    resource_id: vannak.resourceId, starts_at: day.toISOString(), ends_at: new Date(day.getTime() + 3_600_000).toISOString(),
  })
  const other = await request.post(`${API}/providers/me/bookings/${walk.booking.id}/cancel`, { headers: { authorization: `Bearer ${ts}` }, data: {} })
  expect([403, 404], "Sophea cancels a booking on Vannak's calendar").toContain(other.status())
  const mine = await request.get(`${API}/providers/me/bookings?from=${new Date(day.getTime() - 86_400_000).toISOString()}&to=${new Date(day.getTime() + 86_400_000).toISOString()}`, {
    headers: { authorization: `Bearer ${ts}` },
  })
  expect(mine.ok()).toBeTruthy()
  expect(JSON.stringify(await mine.json())).not.toContain(walk.booking.id)
})

test("a new partner signs up, confirms the email, waits for approval, and after approval every partner page opens", async ({ page, request }) => {
  const email = uniqueEmail("partner")
  const name = `E2E Partner ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
  await page.goto(`${PORTAL}/login`)
  await page.getByRole("tab", { name: "New partner" }).click()
  await page.locator('input[name="name"]').fill(name)
  await page.locator('input[name="email"]').fill(email)
  await page.locator('input[name="password"]').fill(PASSWORD)
  await page.locator('input[name="confirm"]').fill(PASSWORD)
  await page.locator('button[type="submit"]').click()
  await expect(page.getByText(`We emailed a link to ${email}`)).toBeVisible({ timeout: 30_000 })
  const mail = await waitForMail(request, email)
  const link = linkIn(mail.html, "verify-account")
  expect(link, "a confirmation link").toBeTruthy()
  await page.goto(link!)
  await expect(page.getByText("Your email is confirmed.")).toBeVisible({ timeout: 30_000 })

  // Signed in, but not approved yet: the page says so.
  await signIn(page, email)
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
  await expect(page.getByText(/waiting for the shop's approval/).first()).toBeVisible({ timeout: 30_000 })
  await checkA11y(page, "partner waiting for approval")

  const { providers } = await adminGet(request, "/admin/booking/providers")
  const provider = providers.find((p: { email: string }) => p.email === email)
  expect(provider?.status).toBe("pending")
  await adminPost(request, `/admin/booking/providers/${provider.id}`, { status: "active" })

  await signIn(page, email)
  await expect(page).not.toHaveURL(/\/login/, { timeout: 30_000 })
  for (const path of ["/", "/hours", "/services", "/packages", "/earnings", "/profile"]) {
    const res = await page.goto(`${PORTAL}${path}`)
    expect(res?.status(), path).toBeLessThan(400)
    await expect(page.locator("h1, h2").first(), path).toBeVisible()
    await expect(page).toHaveTitle(/.+/)
    await checkA11y(page, `partner ${path}`)
    await expectNoHorizontalScroll(page, `partner ${path}`)
  }
})
