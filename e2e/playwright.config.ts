import { defineConfig } from "@playwright/test"

// Browser tests (TASKS T-05, docs/TEST_STRATEGY.md L5). Run through
// scripts/test/e2e.sh, which starts the category's test stack and runs
// Playwright inside its network (STOREFRONT_URL = http://storefront:8000).
//
// E2E_TARGET=staging-local (scripts/staging-local.sh <category> e2e): the
// browser runs in the local staging's network and visits its https names
// (docs/STAGING_LOCAL.md). The stack has its own CA, so HTTPS errors are
// ignored; Chromium resolves *.localhost to loopback by itself, so the names
// are mapped to the Traefik container.
const stagingLocal = process.env.E2E_TARGET === "staging-local"
const stagingLocalUse = stagingLocal
  ? {
      ignoreHTTPSErrors: true,
      // Each worker is its own "visitor" for the per-IP sign-in limits (the stack's
      // CLIENT_IP_HEADER=x-test-ip); the CI stack ignores the header.
      // Only when E2E_WORKER_IP=1 (a stack whose shop and backend read x-test-ip).
      ...(process.env.E2E_WORKER_IP === "1"
        ? { extraHTTPHeaders: { "x-test-ip": `10.9.${Number(process.env.TEST_PARALLEL_INDEX ?? 0) % 250}.${Number(process.env.TEST_WORKER_INDEX ?? 0) % 250}` } }
        : {}),
      launchOptions: { args: ["--host-resolver-rules=MAP *.localhost traefik, MAP api.resend.com traefik"] },
    }
  : {}

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: Number(process.env.E2E_WORKERS ?? 2),
  // One retry in CI only; a test that passes only on retry is reported as
  // flaky (TEST_STRATEGY §3).
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { outputFolder: "report", open: "never" }]],
  outputDir: "results",
  use: {
    baseURL: process.env.STOREFRONT_URL ?? "http://localhost:8000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    ...stagingLocalUse,
  },
  projects: [
    {
      name: "desktop",
      use: { browserName: "chromium", viewport: { width: 1280, height: 800 } },
    },
    {
      name: "phone",
      use: {
        browserName: "chromium",
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      },
    },
  ],
})
