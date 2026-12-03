"use client"

import { startGoogleLogin } from "@lib/data/google-auth"
import ErrorMessage from "@modules/checkout/components/error-message"
import { useParams, useSearchParams } from "next/navigation"
import { useTransition } from "react"

// "Continue with Google" (TASKS P1-20). Shown only when the backend has the
// Google provider (NEXT_PUBLIC_GOOGLE_SIGN_IN=true, baked in at build).
const ERRORS: Record<string, string> = {
  exists:
    "This email already has an account. Sign in with your email and password.",
  failed: "Google sign-in didn't work. Please try again.",
  blocked: "This account is blocked. Please contact the shop.",
}

export default function GoogleSignIn() {
  const { countryCode } = useParams<{ countryCode: string }>()
  const code = useSearchParams().get("google_error")
  const [pending, startTransition] = useTransition()

  if (process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN !== "true") {
    return null
  }

  return (
    <div className="w-full mt-4 flex flex-col gap-y-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => startGoogleLogin(countryCode))}
        className="w-full h-10 rounded-md border border-ui-border-base text-small-regular hover:bg-ui-bg-subtle disabled:opacity-50"
        data-testid="google-sign-in-button"
      >
        Continue with Google
      </button>
      <ErrorMessage
        error={code ? ERRORS[code] ?? ERRORS.failed : null}
        data-testid="google-sign-in-error"
      />
    </div>
  )
}
