import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import { generateKeyPairSync } from "node:crypto"
import jwt from "jsonwebtoken"
import { AUTH_LIMITS } from "@medusa-platform/medusa-core/api/auth-guards"

// Sign in with Google for customers (TASKS P1-20) through Medusa's real
// routes and the installed @medusajs/auth-google provider. Google is mocked:
// the token exchange (global fetch to oauth2.googleapis.com) and the signing
// keys (jwks-rsa, which the provider requires lazily). Existing password
// accounts are refused, never linked (owner, 2026-12-03).
process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com"
process.env.GOOGLE_CLIENT_SECRET = "test-secret"
process.env.GOOGLE_CALLBACK_URL = "https://shop.example.com/api/auth/google/callback"
// Per-IP limit test: the client IP comes from this test header.
process.env.CLIENT_IP_HEADER = "x-test-ip"
jest.setTimeout(120 * 1000)

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
// `mock` prefix: jest.mock factories may only use such variables.
const mockPublicPem = publicKey.export({ type: "spki", format: "pem" })
const KID = "test-kid"

jest.mock(
  require.resolve("jwks-rsa", {
    paths: [require("node:path").dirname(require.resolve("@medusajs/auth-google"))],
  }),
  () => () => ({
    getSigningKey: (_kid: string, cb: (err: Error | null, key?: object) => void) =>
      cb(null, { getPublicKey: () => mockPublicPem }),
  })
)

let nextIdToken = ""
const realFetch = global.fetch
beforeAll(() => {
  jest.spyOn(global, "fetch").mockImplementation((input, init) => {
    if (String(input).startsWith("https://oauth2.googleapis.com/token")) {
      return Promise.resolve(new Response(JSON.stringify({ id_token: nextIdToken })))
    }
    return realFetch(input, init)
  })
})
afterAll(() => jest.restoreAllMocks())

function googleIdToken(sub: string, email: string) {
  return jwt.sign(
    { sub, email, email_verified: true, given_name: "Sok", family_name: "Dara" },
    privateKey.export({ type: "pkcs8", format: "pem" }),
    {
      algorithm: "RS256",
      keyid: KID,
      audience: process.env.GOOGLE_CLIENT_ID,
      issuer: "https://accounts.google.com",
    }
  )
}

const claims = (token: string) =>
  JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"))

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("Sign in with Google (TASKS P1-20)", () => {
      let storeKey = ""
      beforeEach(async () => {
        const key = await getContainer().resolve(Modules.API_KEY).createApiKeys({
          title: "Store",
          type: "publishable",
          created_by: "test",
        })
        storeKey = key.token
      })

      // What the storefront does: start, then pass Google's query to the
      // callback route.
      async function googleSignIn(sub: string, email: string): Promise<string> {
        const start = await api.post("/auth/customer/google", {})
        const location = new URL(start.data.location)
        nextIdToken = googleIdToken(sub, email)
        const { data } = await api.get(
          `/auth/customer/google/callback?code=test-code&state=${location.searchParams.get("state")}`
        )
        return data.token
      }

      it("sends the customer to Google with the configured callback", async () => {
        const { data } = await api.post("/auth/customer/google", {})
        const location = new URL(data.location)
        expect(location.origin).toEqual("https://accounts.google.com")
        expect(location.searchParams.get("client_id")).toEqual(process.env.GOOGLE_CLIENT_ID)
        expect(location.searchParams.get("redirect_uri")).toEqual(process.env.GOOGLE_CALLBACK_URL)
        expect(location.searchParams.get("state")).toBeTruthy()
      })

      it("creates the customer on the first sign-in, then signs the same customer in", async () => {
        const token = await googleSignIn("google-sub-1", "new@example.com")
        expect(claims(token).actor_id).toEqual("")
        expect(claims(token).user_metadata).toMatchObject({ email: "new@example.com", given_name: "Sok" })

        const registration = {
          headers: { "x-publishable-api-key": storeKey, authorization: `Bearer ${token}` },
        }
        await api.post("/store/customers", { email: "new@example.com", first_name: "Sok", last_name: "Dara" }, registration)
        const refreshed = await api.post("/auth/token/refresh", {}, registration)
        const { data: me } = await api.get("/store/customers/me", {
          headers: { "x-publishable-api-key": storeKey, authorization: `Bearer ${refreshed.data.token}` },
        })
        expect(me.customer).toMatchObject({ email: "new@example.com", has_account: true })

        const again = await googleSignIn("google-sub-1", "new@example.com")
        expect(claims(again).actor_id).toEqual(me.customer.id)
      })

      it("refuses an email that already has a password account", async () => {
        await getContainer()
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "taken@example.com", has_account: true })
        const token = await googleSignIn("google-sub-2", "taken@example.com")
        const error = await api
          .post(
            "/store/customers",
            { email: "taken@example.com" },
            { headers: { "x-publishable-api-key": storeKey, authorization: `Bearer ${token}` } }
          )
          .catch((e) => e.response)
        expect(error.status).toBeGreaterThanOrEqual(400)
        expect(error.data.message).toMatch(/already (exists|has an account)/i)
        const customers = await getContainer()
          .resolve(Modules.CUSTOMER)
          .listCustomers({ email: "taken@example.com" })
        expect(customers).toHaveLength(1)
      })

      it("limits Google sign-in starts and callbacks per IP", async () => {
        const call = (method: "post" | "get", path: string, ip: string) =>
          (method === "post"
            ? api.post(path, {}, { headers: { "x-test-ip": ip } })
            : api.get(path, { headers: { "x-test-ip": ip } })
          )
            .then((r) => r.status)
            .catch((e) => e.response.status)
        for (let i = 0; i < AUTH_LIMITS.login; i++) {
          expect(await call("post", "/auth/customer/google", "203.0.113.20")).toEqual(200)
        }
        expect(await call("post", "/auth/customer/google", "203.0.113.20")).toEqual(429)
        expect(await call("post", "/auth/customer/google", "203.0.113.21")).toEqual(200)

        const callback = "/auth/customer/google/callback?code=x&state=unknown"
        for (let i = 0; i < AUTH_LIMITS.login; i++) {
          expect(await call("get", callback, "203.0.113.22")).toEqual(401)
        }
        expect(await call("get", callback, "203.0.113.22")).toEqual(429)
      })

      it("rejects a callback with an unknown state", async () => {
        const error = await api
          .get("/auth/customer/google/callback?code=x&state=unknown")
          .catch((e) => e.response)
        expect(error.status).toEqual(401)
      })
    })
  },
})
