"use client"

import { useState } from "react"
import { clearSale } from "@/lib/sale-store"
import { api, type Shift } from "@/lib/api"
import { formatMoney } from "@/lib/cart"
import { loadSale } from "@/lib/sale-store"

// Close the shift (TASKS P2-10 over close-pos-shift, P2-04): count the drawer,
// the backend computes the expected cash from the shift's cash sales and
// returns the variance (counted − expected; negative = cash missing).

type Closed = { shift: Shift & { expected_cash: number | string; counted_cash: number | string }; variance: number }

export function CloseShift({ shift, onCancel, onDone }: { shift: Shift; onCancel: () => void; onDone: () => void }) {
  const [counted, setCounted] = useState("")
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Closed | null>(null)
  // Enter (or the button) asks once, then a second Enter closes the shift.
  const [confirming, setConfirming] = useState(false)
  const currency = shift.currency_code
  // A sale whose answer was lost may be recorded: say so before closing (it
  // is a warning, not a block; an admin may need to close a stuck shift).
  const [unsure] = useState(() => !!loadSale(shift.id)?.uncertain)

  const close = async () => {
    setBusy(true)
    setError(null)
    try {
      const body: Record<string, unknown> = { shift_id: shift.id, counted_cash: Number(counted) }
      if (notes.trim()) body.notes = notes.trim()
      setResult(await api<Closed>("shifts/close", { method: "POST", body }))
      // The shift is over: its saved sale (cart, customer) goes with it.
      clearSale(shift.id)
    } catch (e) {
      setError((e as Error).message)
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  if (result) {
    const v = result.variance
    return (
      <div className="card mx-auto flex max-w-md flex-col gap-3 p-6">
        <h2 className="text-xl font-semibold">Shift closed</h2>
        <Line label="Opening cash" value={formatMoney(shift.opening_cash, currency)} />
        <Line label="Expected in drawer" value={formatMoney(result.shift.expected_cash, currency)} />
        <Line label="Counted" value={formatMoney(result.shift.counted_cash, currency)} />
        <div
          className={`flex justify-between rounded-lg p-3 text-lg font-semibold ${
            v === 0 ? "bg-ui-tag-green-bg text-ui-tag-green-text" : v < 0 ? "bg-ui-tag-red-bg text-ui-tag-red-text" : "bg-ui-tag-orange-bg text-ui-tag-orange-text"
          }`}
        >
          <span>{v === 0 ? "Drawer matches" : v < 0 ? "Cash short" : "Cash over"}</span>
          <span className="tabular-nums">{formatMoney(Math.abs(v), currency)}</span>
        </div>
        <button className="btn-primary" onClick={onDone}>
          Done
        </button>
      </div>
    )
  }

  const amount = Number(counted)
  const valid = counted.trim() !== "" && Number.isFinite(amount) && amount >= 0

  return (
    <form
      className="card mx-auto flex max-w-md flex-col gap-3 p-6"
      onSubmit={(e) => {
        e.preventDefault()
        if (!valid || busy) return
        if (confirming) close()
        else setConfirming(true)
      }}
    >
      <h2 className="text-xl font-semibold">Close shift</h2>
      <p className="text-ui-fg-subtle">
        Count all the cash in the drawer, including the {formatMoney(shift.opening_cash, currency)} you started with.
      </p>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Cash counted</span>
        <input
          className="field text-right text-xl tabular-nums"
          inputMode="decimal"
          type="number"
          min={0}
          step="0.01"
          value={counted}
          onChange={(e) => {
            setCounted(e.target.value)
            setConfirming(false)
          }}
          autoFocus
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">Notes (optional)</span>
        <textarea className="field" rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {unsure && (
        <p role="alert" className="rounded-lg bg-ui-tag-orange-bg p-3 text-sm text-ui-tag-orange-text">
          A sale on this shift got no answer, so it may be recorded. Go back and press “Check and start new” first;
          the drawer count must include its cash.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-ui-fg-error">
          {error}
        </p>
      )}
      {confirming && (
        <p role="status" className="rounded-lg bg-ui-bg-subtle p-3 text-sm">
          Close the shift with {formatMoney(amount, currency)} counted? You can't sell on it afterwards. Press Enter or
          Confirm to close it.
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn-secondary"
          onClick={confirming ? () => setConfirming(false) : onCancel}
          disabled={busy}
        >
          {confirming ? "Change count" : "Back to selling"}
        </button>
        <button type="submit" className="btn-danger flex-1" disabled={!valid || busy} autoFocus={confirming}>
          {busy ? "Closing…" : confirming ? "Confirm close" : "Close shift"}
        </button>
      </div>
    </form>
  )
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-ui-fg-subtle">{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  )
}
