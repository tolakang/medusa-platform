import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import jwt from "jsonwebtoken"
import lowercaseCashierIdentities from "../../src/scripts/lowercase-cashier-identities"
import { POS_MODULE } from "../../src/modules/pos"
import type PosModuleService from "../../src/modules/pos/service"
import { openPosShiftWorkflow } from "../../src/workflows/pos-shift"

// TASKS P2-03: the `cashier` actor type, invite-only (BUILD_PLAN §9.2). Real
// routes: an admin invites, the cashier registers with Medusa's emailpass
// routes, accepts the invitation and signs in. Tokens for admins and customers
// are signed with the test secret (Medusa's default "supersecret"), as in
// checkout-acceptance.spec.ts.
jest.setTimeout(180 * 1000)

const SECRET = "supersecret"
const PASSWORD = "cashier-pass-123"
const POS_ORIGIN = "http://pos.example.test"

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("Cashier actor type (TASKS P2-03)", () => {
      beforeAll(() => {
        process.env.POS_CORS = POS_ORIGIN
      })
      afterAll(() => {
        delete process.env.POS_CORS
      })

      const bearer = (token: string) => ({ headers: { authorization: `Bearer ${token}` } })
      // The status of a refused request (axios throws on 4xx).
      const fail = (p: Promise<unknown>): Promise<{ status: number; data?: { message?: string } }> =>
        p.then(() => ({ status: 200 })).catch((e) => e.response)

      const adminAuth = async () => {
        const container = getContainer()
        const user = await container.resolve(Modules.USER).createUsers({ email: `admin-${Date.now()}@example.com` })
        const identity = await container.resolve(Modules.AUTH).createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: user.email }],
          app_metadata: { user_id: user.id },
        })
        return bearer(
          jwt.sign({ actor_id: user.id, actor_type: "user", auth_identity_id: identity.id }, SECRET, {
            expiresIn: "1d",
          })
        )
      }

      const invite = async (email: string, name = "Sokha") => {
        const { data } = await api.post("/admin/pos/cashiers", { name, email }, await adminAuth())
        // The admin hands this code to the cashier (REVIEW_FIXES B11).
        return { ...data.cashier, invite_code: data.invite_code as string }
      }
      const code = (invited: { invite_code: string }) => ({ invite_code: invited.invite_code })
      const register = async (email: string) => {
        const { data } = await api.post("/auth/cashier/emailpass/register", { email, password: PASSWORD })
        return data.token as string
      }
      const signIn = async (email: string) => {
        const { data } = await api.post("/auth/cashier/emailpass", { email, password: PASSWORD })
        return data.token as string
      }

      it("an invited cashier registers, accepts, signs in and reads /pos/cashiers/me", async () => {
        const cashier = await invite("Cashier.One@Example.com")
        expect(cashier).toEqual(
          expect.objectContaining({ email: "cashier.one@example.com", name: "Sokha", is_active: true })
        )
        expect(cashier.invite_code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/)

        const registration = await register("cashier.one@example.com")
        // The invited email alone isn't enough: no code or a wrong code is refused.
        expect((await fail(api.post("/pos/cashiers/accept", {}, bearer(registration)))).status).toEqual(400)
        const wrong = await fail(
          api.post("/pos/cashiers/accept", { invite_code: "AAAAA-AAAAA" }, bearer(registration))
        )
        expect(wrong.status).toEqual(400)
        expect(wrong.data?.message).toContain("invite code")
        const { data: accepted } = await api.post("/pos/cashiers/accept", code(cashier), bearer(registration))
        expect(accepted.cashier.id).toEqual(cashier.id)
        // Once the password is set the admin list no longer shows the code (F-105 #8).
        const { data: list } = await api.get("/admin/pos/cashiers", await adminAuth())
        expect(list.cashiers.find((c: { id: string }) => c.id === cashier.id)).toEqual(
          expect.objectContaining({ password_set: true, invite_code: null })
        )
        // Inviting the same email again is refused with a message the admin page shows.
        const dup = await fail(api.post("/admin/pos/cashiers", { name: "Again", email: cashier.email }, await adminAuth()))
        expect(dup.data?.message).toContain("already exists")
        expect(dup.status).toEqual(422)

        const token = await signIn("cashier.one@example.com")
        const { data: me } = await api.get("/pos/cashiers/me", bearer(token))
        expect(me.cashier).toEqual(expect.objectContaining({ id: cashier.id, email: cashier.email }))

        // A signed-in cashier can't accept again.
        expect((await fail(api.post("/pos/cashiers/accept", code(cashier), bearer(token)))).status).toEqual(400)
      })

      it("F-210: a case variant of an accepted cashier's email can't take the invitation again", async () => {
        const cashier = await invite("cashier.two@example.com")
        const registration = await register("cashier.two@example.com")
        await api.post("/pos/cashiers/accept", code(cashier), bearer(registration))
        // Registration lower-cases the email, so this is the same identity: refused.
        const again = await fail(
          api.post("/auth/cashier/emailpass/register", { email: "Cashier.Two@EXAMPLE.com", password: "attacker-pass-1" })
        )
        expect(again.status).toBeGreaterThanOrEqual(400)
        // Sign-in with capitals finds the lower-case identity.
        const { data } = await api.post("/auth/cashier/emailpass", {
          email: "CASHIER.TWO@example.com",
          password: PASSWORD,
        })
        expect(data.token).toBeTruthy()
        // An identity that exists only with capitals can't be linked with the spent code.
        const auth = getContainer().resolve(Modules.AUTH)
        await auth.createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: "Cashier.Two@Example.COM" }],
        })
        await auth.updateProvider("emailpass", { entity_id: "Cashier.Two@Example.COM", password: "attacker-pass-1" })
        const stray = await api.post("/auth/cashier/emailpass", {
          email: "Cashier.Two@Example.COM",
          password: "attacker-pass-1",
        })
        const replay = await fail(api.post("/pos/cashiers/accept", code(cashier), bearer(stray.data.token)))
        expect(replay.status).toEqual(400)
        expect(replay.data?.message).toContain("already accepted")
      })

      // An identity made with capitals before the core email middleware: stored as typed.
      const capitalIdentity = async (typed: string) => {
        const auth = getContainer().resolve(Modules.AUTH)
        await auth.createAuthIdentities({ provider_identities: [{ provider: "emailpass", entity_id: typed }] })
        await auth.updateProvider("emailpass", { entity_id: typed, password: PASSWORD })
      }

      it("F-210: a pending cashier whose identity has capitals accepts and then signs in with the lower-case email", async () => {
        const cashier = await invite("pending.caps@example.com")
        await capitalIdentity("Pending.Caps@Example.com")
        // The capitalised identity still signs in as typed (no lock-out) and accepts.
        const { data } = await api.post("/auth/cashier/emailpass", {
          email: "Pending.Caps@Example.com",
          password: PASSWORD,
        })
        const { data: accepted } = await api.post("/pos/cashiers/accept", code(cashier), bearer(data.token))
        expect(accepted.cashier.id).toEqual(cashier.id)
        // Accepting lower-cased the identity: the email on the invitation signs in.
        const token = await signIn("pending.caps@example.com")
        const { data: me } = await api.get("/pos/cashiers/me", bearer(token))
        expect(me.cashier.id).toEqual(cashier.id)
        const { data: list } = await api.get("/admin/pos/cashiers", await adminAuth())
        expect(list.cashiers.find((c: { id: string }) => c.id === cashier.id)).toEqual(
          expect.objectContaining({ password_set: true, invite_code: null })
        )
      })

      it("F-210: an accepted capitalised identity blocks a second accept with the spent code", async () => {
        const cashier = await invite("spent.caps@example.com")
        await capitalIdentity("Spent.Caps@Example.com")
        // Link it as an account accepted before this fix (still capitalised).
        const auth = getContainer().resolve(Modules.AUTH)
        const [pi] = await auth.listProviderIdentities({ entity_id: "Spent.Caps@Example.com", provider: "emailpass" })
        await auth.updateAuthIdentities({ id: pi.auth_identity_id as string, app_metadata: { cashier_id: cashier.id } })
        // A second, lower-case registration token (signed here: the register route is rate limited per IP).
        const second = await auth.createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: "spent.caps@example.com" }],
        })
        const other = jwt.sign({ actor_id: "", actor_type: "cashier", auth_identity_id: second.id }, SECRET, {
          expiresIn: "1d",
        })
        const replay = await fail(api.post("/pos/cashiers/accept", code(cashier), bearer(other)))
        expect(replay.status).toEqual(400)
        expect(replay.data?.message).toContain("already accepted")
      })

      it("F-210: the one-off script lower-cases pending capitalised identities and leaves two-login cases alone", async () => {
        const pending = await invite("script.pending@example.com")
        await capitalIdentity("Script.Pending@EXAMPLE.com")
        await invite("script.twin@example.com", "Twin")
        await capitalIdentity("Script.Twin@example.com")
        await capitalIdentity("script.twin@example.com")
        // Before the fix-up the lower-case email finds no identity.
        const before = await fail(
          api.post("/auth/cashier/emailpass", { email: "script.pending@example.com", password: PASSWORD })
        )
        expect(before.status).toEqual(401)

        await lowercaseCashierIdentities({ container: getContainer(), args: [] } as never)

        const token = await signIn("script.pending@example.com")
        const { data } = await api.post("/pos/cashiers/accept", code(pending), bearer(token))
        expect(data.cashier.id).toEqual(pending.id)
        const auth = getContainer().resolve(Modules.AUTH)
        const twins = await auth.listProviderIdentities({
          provider: "emailpass",
          entity_id: { $ilike: "script.twin@example.com" } as never,
        })
        expect(twins.map((p) => p.entity_id).sort()).toEqual(["Script.Twin@example.com", "script.twin@example.com"])
        // A second run changes nothing.
        await lowercaseCashierIdentities({ container: getContainer(), args: [] } as never)
      })

      it("refuses a registration without an invitation", async () => {
        const registration = await register("stranger@example.com")
        const res = await fail(
          api.post("/pos/cashiers/accept", { invite_code: "AAAAA-AAAAA" }, bearer(registration))
        )
        expect(res.status).toEqual(400)
        expect(res.data?.message).toContain("no active cashier invitation")

        // Medusa still signs the identity in, but the token has no cashier, so
        // every /pos route refuses it.
        const token = await signIn("stranger@example.com")
        expect((await fail(api.get("/pos/cashiers/me", bearer(token)))).status).toEqual(401)
      })

      it("a registration token alone can't use other /pos routes", async () => {
        await invite("pending@example.com")
        const registration = await register("pending@example.com")
        expect((await fail(api.get("/pos/cashiers/me", bearer(registration)))).status).toEqual(401)
      })

      it("a deactivated cashier is locked out at once", async () => {
        const cashier = await invite("leaver@example.com")
        await api.post("/pos/cashiers/accept", code(cashier), bearer(await register("leaver@example.com")))
        const token = await signIn("leaver@example.com")
        expect((await api.get("/pos/cashiers/me", bearer(token))).status).toEqual(200)

        await getContainer()
          .resolve<PosModuleService>(POS_MODULE)
          .updatePosCashiers({ id: cashier.id, is_active: false })
        expect((await fail(api.get("/pos/cashiers/me", bearer(token)))).status).toEqual(401)
      })

      it("an inactive invitation can't be accepted", async () => {
        const cashier = await invite("inactive@example.com")
        await getContainer()
          .resolve<PosModuleService>(POS_MODULE)
          .updatePosCashiers({ id: cashier.id, is_active: false })
        const res = await fail(
          api.post("/pos/cashiers/accept", code(cashier), bearer(await register("inactive@example.com")))
        )
        expect(res.status).toEqual(400)
      })

      it("cashiers can't use the admin API, and admins or customers can't use /pos", async () => {
        const till = await invite("till@example.com")
        await api.post("/pos/cashiers/accept", code(till), bearer(await register("till@example.com")))
        const cashierToken = await signIn("till@example.com")

        // P2-13 (acceptance): a cashier token can't call /admin/*.
        expect((await fail(api.get("/admin/products", bearer(cashierToken)))).status).toEqual(401)
        expect((await fail(api.get("/admin/pos/cashiers", bearer(cashierToken)))).status).toEqual(401)

        const admin = await adminAuth()
        expect((await fail(api.get("/pos/cashiers/me", admin))).status).toEqual(401)

        const customer = await getContainer().resolve(Modules.CUSTOMER).createCustomers({ email: "shopper@example.com" })
        const customerToken = jwt.sign({ actor_id: customer.id, actor_type: "customer" }, SECRET, { expiresIn: "1d" })
        expect((await fail(api.get("/pos/cashiers/me", bearer(customerToken)))).status).toEqual(401)

        expect((await fail(api.get("/pos/cashiers/me"))).status).toEqual(401)
      })

      it("admins invite with a valid, unique email; customers can't invite", async () => {
        const admin = await adminAuth()
        expect((await fail(api.post("/admin/pos/cashiers", { name: "X", email: "not-an-email" }, admin))).status).toEqual(400)
        expect((await fail(api.post("/admin/pos/cashiers", { name: "", email: "x@example.com" }, admin))).status).toEqual(400)

        await api.post("/admin/pos/cashiers", { name: "A", email: "dup@example.com" }, admin)
        const dup = await fail(api.post("/admin/pos/cashiers", { name: "B", email: "DUP@example.com" }, admin))
        expect(dup.status).toEqual(422)

        const { data } = await api.get("/admin/pos/cashiers", admin)
        expect(data.cashiers.map((c: { email: string }) => c.email)).toContain("dup@example.com")

        expect((await fail(api.post("/admin/pos/cashiers", { name: "C", email: "c@example.com" }))).status).toEqual(401)
      })

      it("cashier sign-up needs a password of at least 8 characters", async () => {
        await invite("short@example.com")
        const res = await fail(api.post("/auth/cashier/emailpass/register", { email: "short@example.com", password: "123" }))
        expect(res.status).toEqual(400)
      })

      it("/pos answers CORS for POS_CORS origins only", async () => {
        const allowed = await fail(api.get("/pos/cashiers/me", { headers: { origin: POS_ORIGIN } }))
        const allowedHeaders = (allowed as unknown as { headers: Record<string, string> }).headers
        expect(allowedHeaders["access-control-allow-origin"]).toEqual(POS_ORIGIN)

        const other = await fail(api.get("/pos/cashiers/me", { headers: { origin: "http://evil.example.test" } }))
        const otherHeaders = (other as unknown as { headers: Record<string, string> }).headers
        expect(otherHeaders["access-control-allow-origin"]).toBeUndefined()
      })

      it("an admin copies a reset link for a cashier who forgot the password", async () => {
        const auth = await adminAuth()
        const cashier = await invite("reset.me@example.com", "Dara")
        // Not signed up yet: the invite code is the way in.
        const early = await fail(api.post(`/admin/pos/cashiers/${cashier.id}/reset-link`, {}, auth))
        expect(early.status).toEqual(400)
        expect(early.data?.message).toContain("invite code")

        await api.post("/pos/cashiers/accept", code(cashier), bearer(await register("reset.me@example.com")))
        const { data } = await api.post(`/admin/pos/cashiers/${cashier.id}/reset-link`, {}, auth)
        expect(data.expires_in_minutes).toEqual(15)
        const link = new URL(data.link)
        expect(link.origin + link.pathname).toEqual(`${POS_ORIGIN}/reset-password`)
        expect(link.searchParams.get("email")).toEqual("reset.me@example.com")

        // The link's token sets a new password (at least 8 characters).
        const token = link.searchParams.get("token")!
        const short = await fail(
          api.post("/auth/cashier/emailpass/update", { email: "reset.me@example.com", password: "short" }, bearer(token))
        )
        expect(short.status).toEqual(400)
        await api.post(
          "/auth/cashier/emailpass/update",
          { email: "reset.me@example.com", password: "new-cashier-pass-1" },
          bearer(token)
        )
        const { data: signedIn } = await api.post("/auth/cashier/emailpass", {
          email: "reset.me@example.com",
          password: "new-cashier-pass-1",
        })
        expect(typeof signedIn.token).toEqual("string")
      })

      it("an admin closes a shift a cashier left open, so the register opens again", async () => {
        const auth = await adminAuth()
        const container = getContainer()
        const pos = container.resolve<PosModuleService>(POS_MODULE)
        const stores = container.resolve(Modules.STORE)
        const [store] = await stores.listStores({}, { relations: ["supported_currencies"] })
        if (!store?.supported_currencies?.length) {
          await stores.updateStores(store.id, { supported_currencies: [{ currency_code: "usd", is_default: true }] })
        }
        const register = await pos.createPosRegisters({ name: "Left open", code: "LEFT-OPEN" })
        const { result: shift } = await openPosShiftWorkflow(container).run({
          input: { register_id: register.id, cashier_id: "pcash_gone", opening_cash: 20 },
        })
        expect((await fail(api.post(`/admin/pos/shifts/${shift.id}/close`, { counted_cash: -1 }, auth))).status).toEqual(400)
        const { data } = await api.post(`/admin/pos/shifts/${shift.id}/close`, { counted_cash: 20, notes: "Cashier left" }, auth)
        expect(data.variance).toEqual(0)
        // The note names the admin and keeps the admin's own words (F-157).
        expect(data.shift.notes).toMatch(/^Closed by admin user_\w+\. Cashier left$/)
        expect(await pos.listPosShifts({ register_id: register.id, status: "open" })).toHaveLength(0)
        // Closing it again is refused.
        expect((await fail(api.post(`/admin/pos/shifts/${shift.id}/close`, { counted_cash: 20 }, auth))).status).toEqual(400)
        // No admin token, no close.
        expect((await fail(api.post(`/admin/pos/shifts/${shift.id}/close`, { counted_cash: 0 }))).status).toEqual(401)
      })
    })
  },
})
