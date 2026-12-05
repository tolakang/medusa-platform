import { Shell } from "@/components/shell"
import { day, money } from "@/lib/format"
import { requireVendor, vendorGet } from "@/lib/server/vendor"

type Payouts = {
  vendor_payouts: {
    id: string
    amount: number
    currency_code: string
    period: string
    status: "pending" | "paid" | "cancelled"
    paid_at: string | null
    reference: string | null
  }[]
  not_yet_paid_out: { currency_code: string; amount: number }[]
  // Earned but held while the marketplace reviews a refund or a cancelled
  // customer order (audit B, MB3). Older backends don't send it.
  on_hold?: { currency_code: string; amount: number }[]
}

const payoutStatus = (p: Payouts["vendor_payouts"][number]) =>
  p.status === "paid" ? `Paid ${day(p.paid_at)}` : p.status === "pending" ? "To be paid" : "Cancelled"

// TASKS P6-09: what the marketplace has paid and owes the vendor
// (GET /vendors/me/payouts, P6-06): one payout per month and currency.
export default async function PayoutsPage() {
  const { token, vendor } = await requireVendor()
  if (vendor.status !== "active") {
    // Shell shows the review / paused screen (no data to load).
    return <Shell vendor={vendor} active="/payouts">{null}</Shell>
  }
  const data = await vendorGet<Payouts>(token, "/vendors/me/payouts")
  return (
    <Shell vendor={vendor} active="/payouts">
      <section className="card p-4 text-sm">
        <h2 className="mb-1 font-semibold">Earned, not in a payout yet</h2>
        {data.not_yet_paid_out.length ? (
          data.not_yet_paid_out.map((p) => (
            <p key={p.currency_code}>{money(p.amount, p.currency_code)}</p>
          ))
        ) : (
          <p className="text-ui-fg-subtle">Nothing yet.</p>
        )}
        {data.on_hold?.length ? (
          <div role="status" className="mt-3 rounded-lg bg-ui-tag-orange-bg px-3 py-2 text-ui-tag-orange-text">
            <p className="font-medium">
              On hold:{" "}
              {data.on_hold.map((p) => money(p.amount, p.currency_code)).join(" + ")}
            </p>
            <p>
              The customer was refunded, or cancelled the order, so the marketplace is reviewing it. It
              isn&apos;t counted in the amount above. After the review it is paid out, reduced or cancelled.
            </p>
          </div>
        ) : null}
        <p className="mt-2 text-ui-fg-subtle">
          Each month the marketplace makes one payout per currency: your order totals minus its commission.
        </p>
      </section>
      <section className="card p-4">
        <h2 className="mb-2 font-semibold">Payouts</h2>
        {data.vendor_payouts.length ? (
          <>
            {/* Phones: one block per payout, so a long reference wraps instead of
                pushing the page sideways (audit B, MB15). */}
            <ul className="flex flex-col divide-y divide-ui-border-base text-sm sm:hidden">
              {data.vendor_payouts.map((p) => (
                <li key={p.id} className="flex flex-col gap-1 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-medium">{p.period}</span>
                    <span>{money(p.amount, p.currency_code)}</span>
                  </div>
                  <span className="text-ui-fg-subtle">{payoutStatus(p)}</span>
                  {p.reference && <span className="break-words text-ui-fg-subtle [overflow-wrap:anywhere]">Reference: {p.reference}</span>}
                </li>
              ))}
            </ul>
          <table className="hidden w-full text-sm sm:table">
            <thead className="text-left text-ui-fg-subtle">
              <tr>
                <th className="py-1">Month</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Reference</th>
              </tr>
            </thead>
            <tbody>
              {data.vendor_payouts.map((p) => (
                <tr key={p.id} className="border-t border-ui-border-base">
                  <td className="py-1">{p.period}</td>
                  <td>{money(p.amount, p.currency_code)}</td>
                  <td>{payoutStatus(p)}</td>
                  <td className="[overflow-wrap:anywhere]">{p.reference ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </>
        ) : (
          <p className="text-sm text-ui-fg-subtle">No payouts yet.</p>
        )}
      </section>
    </Shell>
  )
}
