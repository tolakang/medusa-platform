import { NextResponse } from "next/server"
import { secret } from "@/lib/server/session"

// Container health check (F-163, audit B PB6): 200 only when the settings the
// app can't work without are in place. The manifest check used before passed
// with an unset COOKIE_SECRET or MEDUSA_BACKEND_URL, so a bad deploy stayed
// "healthy" while every sign-in failed. The backend is not called: a backend
// restart must not restart the till. No values are returned, only names.

export const dynamic = "force-dynamic"

export function GET() {
  const problems: string[] = []
  try {
    secret()
  } catch {
    problems.push("COOKIE_SECRET")
  }
  const backend = process.env.MEDUSA_BACKEND_URL?.trim()
  try {
    if (!backend) throw new Error("unset")
    new URL(backend)
  } catch {
    problems.push("MEDUSA_BACKEND_URL")
  }
  return problems.length
    ? NextResponse.json({ status: "misconfigured", problems }, { status: 503 })
    : NextResponse.json({ status: "ok" })
}
