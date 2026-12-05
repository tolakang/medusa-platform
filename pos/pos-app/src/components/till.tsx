"use client"

import { useCallback, useEffect, useState } from "react"
import { logout } from "@/app/login/actions"
import { api, type Register, type Shift } from "@/lib/api"
import { forgetRegister, registerToResume, rememberRegister } from "@/lib/resume"
import { CloseShift } from "./close-shift"
import { RegisterPicker } from "./register-picker"
import { Sell } from "./sell"

// The till's screens (TASKS P2-10): pick a register → open (or continue) its
// shift → sell → close the shift. Everything goes through /api/pos (P2-06).

type Cashier = { id: string; name: string; email: string }
type Screen = { name: "registers" } | { name: "sell"; register: Register; shift: Shift } | { name: "close"; register: Register; shift: Shift }

export function Till({ cashier }: { cashier: Cashier }) {
  const [registers, setRegisters] = useState<Register[] | null>(null)
  const [currency, setCurrency] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [screen, setScreen] = useState<Screen>({ name: "registers" })

  const load = useCallback(async () => {
    setError(null)
    try {
      const { registers, currency_code } = await api<{ registers: Register[]; currency_code?: string | null }>(
        "registers"
      )
      setRegisters(registers)
      setCurrency(currency_code ?? null)
      return registers
    } catch (e) {
      setError((e as Error).message)
      return null
    }
  }, [])

  // Back to the same register's open shift after a reload or a crash, but
  // only the cashier's own shift: on a shared tablet the next cashier lands on
  // the picker, whose handover step applies (F-161).
  useEffect(() => {
    load().then((list) => {
      let saved: string | null = null
      try {
        saved = registerToResume(cashier.id, window.localStorage)
      } catch {
        // Private mode: no memory of the register, the picker is shown.
      }
      const register = list?.find((r) => r.id === saved && r.open_shift?.opened_by === cashier.id)
      if (register?.open_shift) {
        setScreen({ name: "sell", register, shift: register.open_shift })
      }
    })
  }, [load, cashier.id])

  const startSelling = (register: Register, shift: Shift) => {
    try {
      rememberRegister(register.id, cashier.id, window.localStorage)
    } catch {
      // ignore
    }
    setScreen({ name: "sell", register, shift })
  }

  const backToRegisters = async () => {
    setScreen({ name: "registers" })
    await load()
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="no-print flex items-center justify-between gap-3 border-b border-ui-border-base bg-ui-bg-base px-4 py-3">
        <div className="min-w-0">
          <div className="truncate font-semibold">
            {screen.name === "registers" ? "Choose a register" : screen.register.name}
          </div>
          <div className="truncate text-sm text-ui-fg-subtle">
            {cashier.name}
            {screen.name !== "registers" &&
              ` · shift since ${new Date(screen.shift.opened_at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}`}
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          {screen.name === "sell" && (
            <>
              <button className="btn-secondary" onClick={backToRegisters}>
                Registers
              </button>
              <button className="btn-secondary" onClick={() => setScreen({ ...screen, name: "close" })}>
                Close shift
              </button>
            </>
          )}
          <form
            action={logout}
            onSubmit={(e) => {
              // Signing out leaves the shift open for the next cashier; say so.
              if (
                screen.name !== "registers" &&
                !window.confirm("Shift still open. Sign out anyway? The shift stays open until someone closes it.")
              ) {
                e.preventDefault()
                return
              }
              // The next cashier starts at the picker. The sale of an open
              // shift stays saved: it may be an unsure one (F-161).
              try {
                forgetRegister(window.localStorage)
              } catch {
                // ignore
              }
            }}
          >
            <button className="btn-secondary" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </header>

      <main className="flex-1 p-4">
        {error && (
          <div role="alert" className="card mb-4 flex items-center justify-between gap-3 p-4 text-ui-fg-error">
            <span>{error}</span>
            <button className="btn-secondary" onClick={load}>
              Retry
            </button>
          </div>
        )}
        {screen.name === "registers" && (
          <RegisterPicker
            registers={registers}
            cashierId={cashier.id}
            currency={currency}
            onSelect={startSelling}
            onCloseShift={(register, shift) => setScreen({ name: "close", register, shift })}
            onReload={load}
          />
        )}
        {/* Kept mounted (hidden) under Close shift, so "Back to selling" returns
            to the same sale instead of an empty cart. */}
        {(screen.name === "sell" || screen.name === "close") && (
          <div hidden={screen.name !== "sell"}>
            <Sell
              key={screen.shift.id}
              register={screen.register}
              shift={screen.shift}
              active={screen.name === "sell"}
            />
          </div>
        )}
        {screen.name === "close" && (
          <CloseShift
            shift={screen.shift}
            onCancel={() => setScreen({ ...screen, name: "sell" })}
            onDone={backToRegisters}
          />
        )}
      </main>
    </div>
  )
}
