import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import { SELLER_MODULE } from "../../src/modules/seller"
import SellerModuleService from "../../src/modules/seller/service"
import { sellerPayoutBatchWorkflow } from "../../src/workflows/seller/payout"
import { DUPLICATE_REFERENCE_MESSAGE } from "../../src/workflows/seller/steps/payout"
import { adjustSellerCommissionWorkflow } from "../../src/workflows/seller/adjust-commission"
import sellerPayoutBatch, { PAYOUT_NOT_RUN_MESSAGE, runSellerPayoutBatch } from "../../src/jobs/seller-payout-batch"

jest.setTimeout(120 * 1000)

// TASKS P5-05 (plan §9.5): the monthly payout batch approves what is due;
// the shop pays outside Medusa and records it per seller.
medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("seller payouts (TASKS P5-05)", () => {
      let admin: { headers: Record<string, string> }
      let adminId: string
      const sellers = () => getContainer().resolve<SellerModuleService>(SELLER_MODULE)
      const pause = () => new Promise((resolve) => setTimeout(resolve, 20))

      const seller = (handle: string) =>
        sellers().createSellers({ handle, name: handle, email: `${handle}@seller.test`, status: "active" })
      let orders = 0
      const commission = (
        sellerId: string,
        amount: number,
        fields: { status?: "pending" | "approved" | "paid" | "cancelled"; currency_code?: string } = {}
      ) =>
        sellers().createSellerCommissions({
          seller_id: sellerId,
          order_id: `order_${++orders}`,
          order_total: amount * 10,
          rate: 10,
          amount,
          currency_code: "usd",
          ...fields,
        })
      const statusOf = async (id: string) =>
        (await sellers().listSellerCommissions({ id }))[0].status

      beforeEach(async () => {
        const container = getContainer()
        const email = "admin@shop.test"
        const user = await container.resolve(Modules.USER).createUsers({ email })
        adminId = user.id
        await container.resolve(Modules.AUTH).createAuthIdentities({
          provider_identities: [{ provider: "emailpass", entity_id: email }],
          app_metadata: { user_id: user.id },
        })
        await container
          .resolve(Modules.AUTH)
          .updateProvider("emailpass", { entity_id: email, password: "supersecret1" })
        const { data } = await api.post("/auth/user/emailpass", { email, password: "supersecret1" })
        admin = { headers: { authorization: `Bearer ${data.token}` } }
      })

      it("the batch approves pending commissions from before the cutoff, once", async () => {
        const sok = await seller("sok")
        const dara = await seller("dara")
        const early = [await commission(sok.id, 10), await commission(sok.id, 2.5), await commission(dara.id, 4)]
        const done = await commission(sok.id, 99, { status: "paid" })
        const gone = await commission(sok.id, 99, { status: "cancelled" })
        await pause()
        const cutoff = new Date()
        await pause()
        const late = await commission(sok.id, 7)

        const { result } = await sellerPayoutBatchWorkflow(getContainer()).run({ input: { cutoff } })
        expect(result.approved).toEqual(3)
        expect(result.due).toEqual(
          expect.arrayContaining([
            { seller_id: sok.id, currency_code: "usd", amount: 12.5, count: 2 },
            { seller_id: dara.id, currency_code: "usd", amount: 4, count: 1 },
          ])
        )
        for (const c of early) {
          expect(await statusOf(c.id)).toEqual("approved")
        }
        expect(await statusOf(late.id)).toEqual("pending")
        expect(await statusOf(done.id)).toEqual("paid")
        expect(await statusOf(gone.id)).toEqual("cancelled")

        const again = await sellerPayoutBatchWorkflow(getContainer()).run({ input: { cutoff } })
        expect(again.result.approved).toEqual(0)
      })

      it("the report shows what is due and what is pending; paying records it per seller", async () => {
        const sok = await seller("sok")
        const dara = await seller("dara")
        const due = [
          await commission(sok.id, 10, { status: "approved" }),
          await commission(sok.id, 3000, { status: "approved", currency_code: "khr" }),
        ]
        const daraDue = await commission(dara.id, 4, { status: "approved" })
        const notYet = await commission(sok.id, 5)

        const report = (await api.get("/admin/seller-payouts", admin)).data
        expect(report.due).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ seller_id: sok.id, currency_code: "usd", amount: 10, seller: { handle: "sok", name: "sok", payout_hold: false } }),
            expect.objectContaining({ seller_id: sok.id, currency_code: "khr", amount: 3000 }),
            expect.objectContaining({ seller_id: dara.id, amount: 4 }),
          ])
        )
        expect(report.pending).toEqual([expect.objectContaining({ seller_id: sok.id, amount: 5 })])

        // Pay Sok's USD only.
        const paidUsd = await api.post(`/admin/sellers/${sok.id}/payouts`, { currency_code: "USD" }, admin)
        expect(paidUsd.data.paid).toEqual(1)
        expect(paidUsd.data.totals).toEqual([{ seller_id: sok.id, currency_code: "usd", amount: 10, count: 1 }])
        expect(await statusOf(due[0].id)).toEqual("paid")
        expect(await statusOf(due[1].id)).toEqual("approved")

        const paidRest = await api.post(`/admin/sellers/${sok.id}/payouts`, {}, admin)
        expect(paidRest.data.paid).toEqual(1)
        const [paid] = await sellers().listSellerCommissions({ id: due[1].id })
        expect(paid.status).toEqual("paid")
        expect(paid.paid_at).toBeTruthy()

        // Pending and other sellers' commissions are untouched; paying again does nothing.
        expect(await statusOf(notYet.id)).toEqual("pending")
        expect(await statusOf(daraDue.id)).toEqual("approved")
        expect((await api.post(`/admin/sellers/${sok.id}/payouts`, {}, admin)).data.paid).toEqual(0)
      })

      // Owner, 2026-11-25: a refund or cancellation after the commission was
      // paid out is clawed back from the seller's next payout.
      it("claws back a paid commission into the next payout, with a reference and history", async () => {
        const sok = await seller("sok")
        const paidOut = await commission(sok.id, 4, { status: "paid" })
        const adjust = () =>
          adjustSellerCommissionWorkflow(getContainer()).run({
            input: { order_id: paidOut.order_id, kind: "canceled" },
          })
        expect((await adjust()).result.change).toEqual("clawback")
        // Once only: the second event finds nothing new to take back.
        expect((await adjust()).result.change).toEqual("unchanged")
        const [clawback] = await sellers().listSellerAdjustments({ seller_id: sok.id })
        expect(clawback).toEqual(
          expect.objectContaining({ amount: -4, status: "open", order_id: paidOut.order_id, currency_code: "usd" })
        )
        expect(await statusOf(paidOut.id)).toEqual("paid")

        // Nothing approved yet: the clawback waits, and paying records nothing.
        let report = (await api.get("/admin/seller-payouts", admin)).data
        expect(report.adjustments).toEqual([expect.objectContaining({ seller_id: sok.id, amount: -4 })])
        expect(new Date(report.next_payout_date).getTime()).toBeGreaterThan(Date.now() - 86400000)

        // More approved than clawed back: paid net, with the reference.
        const due = await commission(sok.id, 10, { status: "approved" })
        report = (await api.get("/admin/seller-payouts", admin)).data
        expect(report.due).toEqual([
          expect.objectContaining({ seller_id: sok.id, amount: 10, adjustment: -4, net: 6 }),
        ])
        const paid = await api.post(
          `/admin/sellers/${sok.id}/payouts`,
          { reference: "ABA-TX-778899" },
          admin
        )
        expect(paid.data.paid).toEqual(1)
        expect(paid.data.payouts).toEqual([
          expect.objectContaining({ amount: 6, commission_total: 10, adjustment_total: -4, reference: "ABA-TX-778899" }),
        ])
        expect(await statusOf(due.id)).toEqual("paid")
        const [settled] = await sellers().listSellerAdjustments({ id: clawback.id })
        expect(settled.status).toEqual("settled")
        expect(settled.payout_id).toEqual(paid.data.payouts[0].id)

        report = (await api.get("/admin/seller-payouts", admin)).data
        expect(report.adjustments).toEqual([])
        expect(report.history).toEqual([
          expect.objectContaining({ seller_id: sok.id, amount: 6, reference: "ABA-TX-778899" }),
        ])
        const history = (await api.get(`/admin/sellers/${sok.id}/payouts`, admin)).data
        expect(history.payouts).toHaveLength(1)
        expect(history.adjustments).toEqual([expect.objectContaining({ status: "settled" })])
      })

      it("refuses a payout the clawbacks exceed, and leaves everything as it was", async () => {
        const sok = await seller("sok")
        const paidOut = await commission(sok.id, 20, { status: "paid" })
        await adjustSellerCommissionWorkflow(getContainer()).run({
          input: { order_id: paidOut.order_id, kind: "canceled" },
        })
        const due = await commission(sok.id, 5, { status: "approved" })
        const res = await api
          .post(`/admin/sellers/${sok.id}/payouts`, {}, admin)
          .then((r) => r, (e) => e.response)
        expect(res.status).toEqual(400)
        expect(await statusOf(due.id)).toEqual("approved")
        expect(await sellers().listSellerPayouts({ seller_id: sok.id })).toEqual([])
        const [open] = await sellers().listSellerAdjustments({ seller_id: sok.id })
        expect(open.status).toEqual("open")
      })

      it("the batch skips held sellers; approve now approves one seller at once", async () => {
        const sok = await seller("sok")
        const dara = await seller("dara")
        const sokPending = await commission(sok.id, 10)
        const daraPending = await commission(dara.id, 4)
        await api.post(`/admin/sellers/${sok.id}`, { payout_hold: true }, admin)
        await pause()

        const { result } = await sellerPayoutBatchWorkflow(getContainer()).run({ input: { cutoff: new Date() } })
        expect(result.approved).toEqual(1)
        expect(await statusOf(sokPending.id)).toEqual("pending")
        expect(await statusOf(daraPending.id)).toEqual("approved")

        const now = await api.post(`/admin/sellers/${sok.id}/payouts/approve`, {}, admin)
        expect(now.data.approved).toEqual(1)
        expect(await statusOf(sokPending.id)).toEqual("approved")
      })

      it("F-214: payouts and early approvals record the admin; a reference is used once", async () => {
        const sok = await seller("sok")
        const early = await commission(sok.id, 10)
        const batch = await commission(sok.id, 6)
        const khr = await commission(sok.id, 3000, { currency_code: "khr" })
        await pause()
        // The payout day approves on its own: nobody to record.
        await sellerPayoutBatchWorkflow(getContainer()).run({ input: { cutoff: new Date() } })
        expect((await sellers().listSellerCommissions({ id: batch.id }))[0].approved_by).toBeNull()
        // "Approve now" by an admin.
        const later = await commission(sok.id, 4)
        await pause()
        await api.post(`/admin/sellers/${sok.id}/payouts/approve`, {}, admin)
        expect((await sellers().listSellerCommissions({ id: later.id }))[0].approved_by).toEqual(adminId)
        expect(await statusOf(early.id)).toEqual("approved")

        const paid = await api.post(`/admin/sellers/${sok.id}/payouts`, { reference: " ABA-1 " }, admin)
        expect(paid.data.paid).toEqual(4)
        // Two currencies, one transfer reference.
        expect(paid.data.payouts).toHaveLength(2)
        const history = (await api.get("/admin/seller-payouts", admin)).data.history
        expect(history).toHaveLength(2)
        for (const row of history) {
          expect(row).toEqual(expect.objectContaining({ reference: "ABA-1", created_by: adminId }))
        }
        expect(await statusOf(khr.id)).toEqual("paid")

        // The same reference again, for new commissions, is refused and changes nothing.
        const more = await commission(sok.id, 2, { status: "approved" })
        const again = await api.post(`/admin/sellers/${sok.id}/payouts`, { reference: "ABA-1" }, admin).catch((e) => e.response)
        expect(again.status).toEqual(422)
        expect(again.data.message).toEqual(DUPLICATE_REFERENCE_MESSAGE)
        expect(await statusOf(more.id)).toEqual("approved")
        const ok = await api.post(`/admin/sellers/${sok.id}/payouts`, { reference: "ABA-2" }, admin)
        expect(ok.data.paid).toEqual(1)
      })

      it("refuses an unknown seller, a bad body and non-admins", async () => {
        const call = (p: Promise<any>) => p.then((r) => r, (e) => e.response)
        expect((await call(api.post("/admin/sellers/sel_missing/payouts", {}, admin))).status).toEqual(404)
        const sok = await seller("sok")
        expect((await call(api.post(`/admin/sellers/${sok.id}/payouts`, { amount: 5 }, admin))).status).toEqual(400)
        expect((await call(api.post(`/admin/sellers/${sok.id}/payouts`, {}))).status).toEqual(401)
        expect((await call(api.get("/admin/seller-payouts"))).status).toEqual(401)
      })

      it("the job only runs on RESELLER_PAYOUT_DAY, and approves last month's commissions", async () => {
        const today = new Date().getUTCDate()
        if (today > 28) {
          // No payout day can be the 29th to 31st (payoutDay is 1 to 28).
          return
        }
        const sok = await seller("sok")
        const lastMonth = await commission(sok.id, 10)
        // Back-date it to before this month (the job's cutoff is the 1st).
        // (Test setup only: the module's update type has no created_at.)
        await getContainer()
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw("update seller_commission set created_at = ? where id = ?", [
            "2000-01-15T00:00:00Z",
            lastMonth.id,
          ])
        const [moved] = await sellers().listSellerCommissions({ id: lastMonth.id })
        expect(new Date(moved.created_at).getUTCFullYear()).toEqual(2000)
        const thisMonth = await commission(sok.id, 3)

        const original = process.env.RESELLER_PAYOUT_DAY
        try {
          // A day more than the catch-up window away from today (F-213).
          process.env.RESELLER_PAYOUT_DAY = String(today <= 14 ? today + 10 : today - 10)
          await sellerPayoutBatch(getContainer())
          expect(await statusOf(lastMonth.id)).toEqual("pending")

          process.env.RESELLER_PAYOUT_DAY = String(today)
          await sellerPayoutBatch(getContainer())
          expect(await statusOf(lastMonth.id)).toEqual("approved")
          expect(await statusOf(thisMonth.id)).toEqual("pending")
        } finally {
          process.env.RESELLER_PAYOUT_DAY = original
        }
      })

      it("F-213: a missed payout day is made up on the next two days, and the day after alerts if commissions are still pending", async () => {
        const sok = await seller("sok")
        const held = await sellers().createSellers({
          handle: "held",
          name: "held",
          email: "held@seller.test",
          status: "active",
          payout_hold: true,
        })
        const due = await commission(sok.id, 10)
        const onHold = await commission(held.id, 5)
        const db = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION)
        for (const id of [due.id, onHold.id]) {
          await db.raw("update seller_commission set created_at = ? where id = ?", ["2000-01-15T00:00:00Z", id])
        }
        const original = process.env.RESELLER_PAYOUT_DAY
        process.env.RESELLER_PAYOUT_DAY = "10"
        const at = (day: number) => new Date(Date.UTC(2026, 11, day, 2))
        try {
          // Before the payout day: nothing.
          expect(await runSellerPayoutBatch(getContainer(), at(9))).toEqual("none")
          expect(await statusOf(due.id)).toEqual("pending")
          // The worker was down on the 10th and the 11th; the 12th makes it up.
          expect(await runSellerPayoutBatch(getContainer(), at(12))).toEqual("run")
          expect(await statusOf(due.id)).toEqual("approved")
          expect(await statusOf(onHold.id)).toEqual("pending")
          // Again: nothing changes.
          await runSellerPayoutBatch(getContainer(), at(12))
          expect(await statusOf(due.id)).toEqual("approved")
          // The 13th: only a held seller's commission is pending, so no alert.
          expect(await runSellerPayoutBatch(getContainer(), at(13))).toEqual("check")
          // Another due commission left pending (as if the batch never ran) alerts.
          const missed = await commission(sok.id, 3)
          await db.raw("update seller_commission set created_at = ? where id = ?", ["2000-01-16T00:00:00Z", missed.id])
          await expect(runSellerPayoutBatch(getContainer(), at(13))).rejects.toThrow(PAYOUT_NOT_RUN_MESSAGE(1))
          // Two days past the window nothing runs.
          expect(await runSellerPayoutBatch(getContainer(), at(14))).toEqual("none")
        } finally {
          process.env.RESELLER_PAYOUT_DAY = original
        }
      })

      // REVIEW_FIXES B10: a payout waits for a refund that holds a
      // commission's lock, then sees what the refund changed.
      it("a payout doesn't mark paid a commission a refund cancelled meanwhile", async () => {
        const sok = await seller("sok")
        const refunded = await commission(sok.id, 10, { status: "approved" })
        const other = await commission(sok.id, 5, { status: "approved" })

        let release: () => void = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        const holding = getContainer()
          .resolve(Modules.LOCKING)
          .execute(`seller-commission:${refunded.order_id}`, () => held, { timeout: 5, expire: 60 })
        await new Promise((resolve) => setTimeout(resolve, 100))

        const payout = api.post(`/admin/sellers/${sok.id}/payouts`, {}, admin)
        await new Promise((resolve) => setTimeout(resolve, 1500))
        // The payout is waiting: nothing is paid yet.
        expect(await statusOf(other.id)).toEqual("approved")

        // The "refund" cancels the commission while it holds the lock.
        await sellers().updateSellerCommissions({ id: refunded.id, status: "cancelled" })
        release()
        await holding
        await payout

        expect(await statusOf(refunded.id)).toEqual("cancelled")
        expect(await statusOf(other.id)).toEqual("paid")
      })
    })
  },
})
