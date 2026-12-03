import { googleAuthProviders } from "../google-auth"

describe("googleAuthProviders (TASKS P1-20)", () => {
  it("is off unless all three settings are there", () => {
    expect(googleAuthProviders({})).toEqual([])
    expect(googleAuthProviders({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })).toEqual([])
  })

  it("registers the Google provider with the trimmed settings", () => {
    expect(
      googleAuthProviders({
        GOOGLE_CLIENT_ID: " id ",
        GOOGLE_CLIENT_SECRET: "secret",
        GOOGLE_CALLBACK_URL: "https://shop.example.com/api/auth/google/callback",
      })
    ).toEqual([
      {
        resolve: "@medusajs/medusa/auth-google",
        id: "google",
        options: { clientId: "id", clientSecret: "secret", callbackUrl: "https://shop.example.com/api/auth/google/callback" },
      },
    ])
  })
})
