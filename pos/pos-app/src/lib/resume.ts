// Which register the till goes back to after a reload (F-161, audit B PB3).
// Kept free of React so it can be unit tested (`pnpm test`).
//
// The choice is remembered with the cashier who made it, and the till resumes
// only on that cashier's own open shift. Anyone else lands on the register
// picker, whose "shift opened by someone else" step applies.

export const REGISTER_KEY = "pos.register"

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">

export function rememberRegister(registerId: string, cashierId: string, s: Storage): void {
  try {
    s.setItem(REGISTER_KEY, JSON.stringify({ register_id: registerId, cashier_id: cashierId }))
  } catch {
    // Private mode: no memory of the register, the picker is shown.
  }
}

export function forgetRegister(s: Storage): void {
  try {
    s.removeItem(REGISTER_KEY)
  } catch {
    // ignore
  }
}

// The register id to resume, or null (nothing saved, an older plain-id value,
// or saved by another cashier).
export function registerToResume(cashierId: string, s: Storage): string | null {
  try {
    const raw = s.getItem(REGISTER_KEY)
    if (!raw) return null
    const saved = JSON.parse(raw) as { register_id?: unknown; cashier_id?: unknown }
    return typeof saved?.register_id === "string" && saved.cashier_id === cashierId ? saved.register_id : null
  } catch {
    return null
  }
}
