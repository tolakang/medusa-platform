// Which Enter presses complete the sale while Payment is open (F-160, audit B
// PB1). Kept free of React so it can be unit tested (`pnpm test`).
//
// Enter completes the sale from anywhere on the payment screen (Card and QR
// have no field; a quick-cash click leaves focus on a button), except:
// - the scan field: a scanner ends every code with Enter, and a scan must
//   never record a sale (data-scan);
// - a button that has its own Enter action, such as Back (data-no-enter), so
//   Enter on it does what the button says;
// - text fields of the payment form: Enter there submits the form itself.

type Target = { tagName?: string; closest?: (selector: string) => unknown } | null

export function enterCompletesSale(target: Target, inPaymentForm: (t: NonNullable<Target>) => boolean): boolean {
  if (!target) return true
  if (target.closest?.("[data-scan]") || target.closest?.("[data-no-enter]")) return false
  if (target.tagName === "INPUT" && inPaymentForm(target)) return false
  return true
}
