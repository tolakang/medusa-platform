// Sign in with Google for customers (TASKS P1-20; @medusajs/types
// GoogleAuthProviderOptions: clientId, clientSecret, callbackUrl). Off unless
// all three are set (the provider's validateOptions throws without them).
// callbackUrl is the storefront's /api/auth/google/callback and must be
// listed in the Google client's authorized redirect URIs. Used by each app's
// medusa-config in the Auth Module's providers (plan §4: config stays in the
// app, the shared helper here).
export function googleAuthProviders(env: NodeJS.ProcessEnv = process.env) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim()
  const callbackUrl = env.GOOGLE_CALLBACK_URL?.trim()
  if (!clientId || !clientSecret || !callbackUrl) {
    return []
  }
  return [
    {
      resolve: "@medusajs/medusa/auth-google",
      id: "google",
      options: { clientId, clientSecret, callbackUrl },
    },
  ]
}
