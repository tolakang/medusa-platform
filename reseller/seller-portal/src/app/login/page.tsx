"use client"

import { useActionState, useRef, useState } from "react"
import { login, setupAccount, type AuthState } from "./actions"

// Seller sign-in (TASKS P5-08). First time: the shop has invited the email
// (POST /admin/sellers); the seller sets a password here once.

export default function LoginPage() {
  const [mode, setMode] = useState<"login" | "setup">("login")
  // Controlled: React resets an uncontrolled form after each action, which
  // emptied the email after a wrong password.
  const [email, setEmail] = useState("")
  // The same for the invite code (role test 2026-11-25): an error kept the
  // email but emptied the code. Passwords are typed again on purpose.
  const [inviteCode, setInviteCode] = useState("")
  const [loginState, loginAction, loggingIn] = useActionState<AuthState, FormData>(login, {})
  const [setupState, setupAction, settingUp] = useActionState<AuthState, FormData>(setupAccount, {})
  const state = mode === "login" ? loginState : setupState
  // After switching between sign-in and first-time setup the fields change:
  // put the keyboard on the email field (autoFocus only runs on first load).
  const emailRef = useRef<HTMLInputElement>(null)
  const switchMode = () => {
    setMode(mode === "login" ? "setup" : "login")
    emailRef.current?.focus()
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm p-6">
        <h1 className="text-2xl font-semibold">Seller portal</h1>
        <p className="mt-1 text-ui-fg-subtle" aria-live="polite">
          {mode === "login" ? "Sign in to manage your shop." : "First time here? Set a password with your invited email and invite code."}
        </p>

        <form action={mode === "login" ? loginAction : setupAction} className="mt-6 flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Email</span>
            <input
              className="field"
              name="email"
              type="email"
              autoComplete="username"
              required
              autoFocus
              ref={emailRef}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">Password</span>
            <input
              className="field"
              name="password"
              type="password"
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              minLength={mode === "setup" ? 8 : undefined}
              required
            />
          </label>
          {mode === "setup" && (
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">Repeat password</span>
              <input className="field" name="confirm" type="password" autoComplete="new-password" minLength={8} required />
            </label>
          )}
          {mode === "setup" && (
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">Invite code</span>
              <input
                className="field uppercase"
                name="invite_code"
                autoComplete="off"
                autoCapitalize="characters"
                placeholder="XXXXX-XXXXX"
                maxLength={40}
                required
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
              />
            </label>
          )}

          {state.error && (
            <p role="alert" className="rounded-lg bg-ui-tag-red-bg px-3 py-2 text-sm text-ui-tag-red-text">
              {state.error}
            </p>
          )}
          {state.info && (
            <p role="status" className="rounded-lg bg-ui-tag-green-bg px-3 py-2 text-sm text-ui-tag-green-text">{state.info}</p>
          )}

          <button className="btn-primary mt-2" type="submit" disabled={loggingIn || settingUp}>
            {mode === "login" ? (loggingIn ? "Signing in…" : "Sign in") : settingUp ? "Setting up…" : "Set password and sign in"}
          </button>
        </form>

        {mode === "login" && (
          <a href="/forgot-password" className="mt-4 block py-2 text-center text-sm text-ui-fg-interactive">
            Forgot password?
          </a>
        )}
        <button
          type="button"
          className="mt-2 w-full py-2 text-center text-sm text-ui-fg-interactive"
          onClick={switchMode}
        >
          {mode === "login" ? "First time? Set your password" : "Back to sign in"}
        </button>
      </div>
    </main>
  )
}
