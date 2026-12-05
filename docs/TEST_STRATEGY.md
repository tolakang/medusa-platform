# Test strategy

> **Status: approved by the owner 2026-12-02** ("Approve, start T-01"). Tracked as TASKS T-01…T-12 (§8). It adds test layers and CI/CD jobs; it does not change `BUILD_PLAN.md`. The decisions in §9 are still open except the order (T-01 first).
> Date: 2026-12-02. Machine: Apple M4 Pro (12 cores: 8 performance, 4 efficiency), 24 GB RAM. Kiri engine VM: **8 CPUs, 14.7 GB**, Docker API 27.5.1, BuildKit.

## 0. Goals and honest limits

| Goal | Target |
|---|---|
| Catch what today's CI can't: Redis, the separate worker, real images working together, browser flows, upgrades | Layers L4–L8 below |
| Fast feedback | A PR that changes one app: **< 5 min** in CI. Full local run of one category on Kiri: **< 8 min** |
| Error-free (no flaky reds) | Same input → same result; every wait has a timeout; every failure leaves logs and a trace |
| Safe | No real payments, emails or bot messages; production checks are read-only; `release/*` stays the owner's |

**GPU: it won't speed this up.** Everything here is Node, Postgres, Redis and a headless browser: CPU, memory and disk work. Kiri's containers run in a Linux VM, which can't use the Mac's GPU, and GitHub's standard runners have none. Headless Chromium renders on the CPU in tests too. Speed comes from **using all CPU cores in parallel, caching, and doing less** (only what a change touches). Spending effort on GPUs would gain nothing.

## 1. Test layers

| Layer | What | Exists? | Runs on | When | Time budget |
|---|---|---|---|---|---|
| L0 Static | `guard.sh`, typecheck, lint | ✅ | Kiri + CI | every PR | 1 min |
| L1 Unit | Jest unit tests, shared packages' tests | ✅ | Kiri + CI | every PR | 1 min |
| L2 Integration | Medusa test runner: modules + HTTP on real Postgres | ✅ (sharded in CI) | Kiri + CI | every PR | 6 min → 4 min (§4) |
| L3 Image smoke | Each image starts as server / worker / client | ✅ | Kiri + CI | every PR | 2 min |
| **L4 Stack smoke** | Whole category stack from the production images (Postgres, Redis, server, worker, clients): seed, then the main flow by API, and the worker's side effects | ❌ new | Kiri + CI | PR (changed categories), `main` (all) | 3 min / category |
| **L5 Browser E2E** | Playwright: each category's key user journeys in Chromium, desktop and phone size | ❌ new | Kiri + CI | PR (changed categories, smoke tag), nightly (all) | 2–4 min / category |
| **L6 Upgrade** | Previous `main` image + seeded DB → new image: migrations safe, data intact, boot ok | ❌ new | Kiri + CI | PRs with migrations or Medusa upgrades; nightly | 4 min / backend |
| **L7 Resilience and load** | Worker restart mid-job, Redis restart, DB connection drop; light load (k6) on the Store API | ❌ new | Kiri; CI nightly | nightly, before a release | 5 min |
| **L8 Security** | Image vulnerability scan (`kiri scan` = Grype locally; Grype action in CI), `pnpm audit --prod`, secret scan | partly (guard) | Kiri + CI | nightly; release | 3 min |
| **L9 Deploy checks** | Read-only checks against staging after each deploy, and against production after the owner moves `release/*` | ❌ new | CI (scheduled + manual) | after deploy | 1 min |

L0–L3 stay as they are (DEV_FLOW Gates 1–5). L4–L9 are new.

## 2. What each new layer checks, per category

### L4 Stack smoke (API level, `scripts/test/stack-smoke.sh <category>`; ecommerce built in T-03, the other five in T-04)
Common to every backend: `/health` 200 on server; worker running; `/app/` 200; `db:migrate` printed no prompt; seed ran; Store API lists products with a price in USD; Khmer locale present (`/store/locales`).

| Category | Main flow by API | Worker side effect checked |
|---|---|---|
| ecommerce | cart → Cambodian address (province/khan/postal) → shipping option → system payment → complete → order | order-placed subscriber ran (notification row / log line), stock reserved |
| pos | the same online flow + a POS sale on shared stock | stock decreases for both channels |
| booking-services | slot list → hold → cart → complete → booking confirmed; cancel → refund note | hold expiry job releases a slot |
| wholesale | guest refused by the catalog → buyer registers → company + employee → order (T-04; quotes later in E2E) | invoice created by the worker |
| reseller | seller shop domain resolves → order → commission row | commission subscriber ran |
| marketplace | vendor product → customer order → order split per vendor | vendor order created |

### L5 Browser E2E (Playwright, `e2e/<category>/*.spec.ts`; ecommerce `@smoke` built in T-05; pos, reseller, marketplace and the admin sign-in + Locations widget in T-06a; booking and wholesale in T-06b; POS app and portals in T-06c)
Tag `@smoke` = 1–2 journeys per category for PRs; the rest nightly.

| Category | Journeys |
|---|---|
| ecommerce storefront | browse → search (Khmer title shown when Khmer is chosen) → product → cart → checkout with the address picker → order confirmation; sign up / sign in; order lookup |
| admin (all backends) | sign in; Locations widget fills the Cambodian address and saves `kh`; order and customer widgets |
| pos | POS app: sign in, scan/search, sale, receipt; storefront purchase |
| booking | pick service → slot → pay deposit → confirmation; provider portal sees the booking; cancel |
| wholesale | buyer sign in → quick order by SKU → request quote; admin approves |
| reseller | seller portal: pick products, set price; buyer buys on the seller's shop |
| marketplace | vendor portal: add product; customer buys; vendor sees its order |

Every test runs at desktop (1280×800) and phone (390×844) size, with an accessibility check (`@axe-core/playwright`, fail on serious and critical issues only) on the pages it visits. Known issues sit in `e2e/a11y.ts` with their finding until fixed (F-117 and F-118 were fixed in T-06c; the list is empty).

How the test stack serves the storefront (T-05): the browser shares the storefront container's network and opens `http://localhost:8000`, because the storefront's cookies are `Secure` in production and browsers accept those over http only on localhost; the storefront image is built with the fixed key `pk_e2e_<category>`, and `e2e.sh` gives the seeded key that token after seeding.

### L6 Upgrade (`scripts/test/upgrade.sh <category>`)
1. Start the image built from `origin/main` (or the last image tag), migrate, seed, create one order.
2. Stop it; start the new image on the **same database** with `RUN_MIGRATIONS=true`.
3. Check that migrations ran with the safe flags only, `/health` is 200, and the order and stock from step 1 are unchanged.
This is the "upgrade path" half of DEV_FLOW Gate 2 (built in T-07). The snapshot is a count and checksum per table (orders, line items, customers, products, variants, stock levels, reservations, payments); the base version's own smoke checks place the order, and this version's smoke checks then run on the upgraded database. A test migration that zeroes stock fails it.

### L7 Resilience and load
- Kill the worker during an order → restart → the event is handled exactly once (idempotency, Gate 3 rule).
- Restart Redis → server and worker reconnect within 30 s.
- k6: 20 virtual users for 60 s on product list, product page and cart; fail if p95 > 800 ms or errors > 0.5 % on Kiri. This is a regression alarm, not a capacity test.

### L9 Deploy checks (read-only, `scripts/test/deploy-check.sh <url-set>`)
`/health`; storefront home, product and category pages 200; product list has prices; Khmer titles with `x-medusa-locale: km-KH`; TLS valid; security headers present. **No writes, no sign-ins, no orders**, so the same script is safe against production.

## 3. Making it error-free (no flaky reds)

| Cause of flakiness | Rule |
|---|---|
| Waiting with `sleep` | Wait on a condition with a deadline (health URL, log line, DB row); never a bare `sleep`. Every wait loop has a timeout |
| Shared state between tests | Each stack and each test file gets its own database; Playwright tests create their own customer/cart; no test depends on another's order |
| Real outside services | PayWay: system payment provider in tests (the PayWay provider keeps its unit tests); Resend and Telegram tokens empty → log only (already how `.env.example` works); reCAPTCHA test keys |
| Time | Booking tests use fixed dates in the future relative to a fixed "now" passed in, not the wall clock |
| Ports clashing | No fixed host ports in test stacks (§4.2) |
| Leftovers | Every script cleans up its containers, volumes and networks on exit (`trap`), even on failure or Ctrl-C |
| Hard to debug | On failure, keep: compose logs per service, Playwright trace + video + screenshot, Jest output; CI uploads them as artifacts for 7 days |
| A truly flaky test | Playwright `retries: 1` in CI only, and any test that passed only on retry is reported; it goes to a quarantine list in `docs/TASKS.md` with an owner and is fixed or removed within a week. Jest HTTP tests: no retries (DEV_FLOW §6 flaky rule: re-run the job once) |
| Kiri not healthy | Every local script starts with `kiri doctor` (and the known fix in memory: restart `dev.kiri.daemon` on image unpack errors) |

## 4. Speed on Kiri (8 CPUs, 14.7 GB in the VM)

### 4.1 Budget the machine
| Unit | CPU | Memory | How many at once |
|---|---|---|---|
| Jest HTTP worker (one spec file at a time, own DB) | ~1 core | ~1.2 GB (heap limit 4 GB, typical much lower) | 4 |
| One category stack (pg, redis, server, worker, 1–3 clients) | ~2 cores | ~2.5–3.5 GB | 2–3 |
| Playwright worker (Chromium) | ~1 core | ~0.4 GB | 4 per stack |
| Image build (BuildKit) | bursts to all | ~2 GB | 2 |

A local runner script (`scripts/test/run.sh`) reads the CPUs and total memory of the engine's VM (`docker info`; it reports no free memory, so run one category at a time) and picks the parallelism (`KIRI_JOBS`, default `min(cpu/2, mem_gb/3.5)`) so it never swaps; over-committing memory is the usual source of random failures.

### 4.2 Run several stacks at once
Today every `docker-compose.local.yml` uses fixed host ports (9000, 8000, 55432…), so only one stack can run. For tests:
- A separate `docker-compose.test.yml` per category (or one shared, with the category as a variable) with **no host ports**; the test runner runs inside the same Docker network, or uses Kiri's `*.kiri.local` names.
- Each run uses its own compose project name (`-p test-<category>-<run>`), so ecommerce and booking can run side by side.

### 4.3 Faster Postgres for tests only
The test database is thrown away, so it doesn't need crash safety:
- data on `tmpfs`, and `postgres -c fsync=off -c synchronous_commit=off -c full_page_writes=off`.
- The Medusa test runner creates and migrates a database **per spec file**, which is most of each file's 20–40 s. **Measured on Kiri (T-01, wholesale, 63 tests): 168 s → 160 s, only 5 %**, because the Mac's disk is already fast; the CI gain is measured in T-01's PR. Running parts at the same time is the bigger win (84 s, §4.4).
- In GitHub Actions, `services:` can't pass a command, so CI starts this Postgres with a `docker run` step instead.
- Never used for staging or production.

### 4.4 Run the HTTP test parts in parallel locally
`verify.sh` runs `VERIFY_HTTP_SHARDS` parts one after another. Add `VERIFY_HTTP_PARALLEL=<n>`: run the parts at the same time, each in its own Node process (each spec file already gets its own database), and print each part's output when it finishes. Booking locally: ~20 min → ~6 min with 4 parts.

### 4.5 Build images once, cache everything
- **pnpm store cache mount** in every Dockerfile (`RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile`): rebuilds stop downloading packages. Works on Kiri's BuildKit and in CI with buildx.
- Tag images by commit (`<app>:<git sha>`); L3–L7 reuse the same image instead of each building it.
- Compare Kiri's two builders once (`kiri builder use forge|buildkit` + `kiri bench`) and keep the faster one; record the numbers.
- Next.js build cache (`.next/cache`) kept between local builds.

### 4.6 Only test what changed
`scripts/test/affected.sh <base>` (built in T-02) lists the affected apps from `git diff --name-only <base>`:
- a file under `<category>/<app>/` → that app;
- `packages/medusa-core/**` → every backend; `packages/kh-locations/**` → every app that depends on it (read from `package.json`);
- `scripts/**`, `.github/**`, `pnpm-workspace.yaml`, root `package.json` → everything;
- docs only → nothing (guard only).
The same script drives the local runner and CI, so both agree.

### 4.7 Expected times (to confirm by measuring in phase T-1)
| Run | Today | After |
|---|---|---|
| Local: one backend's L2 | ~20 min (booking) | ~5 min |
| Local: one category L0–L5 | n/a | ~8 min |
| CI: PR touching one app | ~10 min | ~4 min |
| CI: docs-only PR | ~10 min | < 1 min |
| CI: `main` full run | ~10 min | ~6 min |
| Nightly (all layers, all categories) | n/a | ~25 min |

## 5. CI/CD in GitHub

### 5.1 Workflows
| Workflow | Trigger | Jobs |
|---|---|---|
| `ci.yml` (existing, extended) | PR, push to `main` | `changes` (affected.sh) → `guard` → `verify` and `http-tests` for affected apps (all on `main`) → `stack-smoke` for categories with an affected backend and `e2e @smoke` for categories with any affected app (portals and the POS app included) → `ci-ok` |
| `nightly.yml` (new) | cron 03:00 Asia/Phnom_Penh (20:00 UTC), manual | everything for every category: full E2E, upgrade, resilience, k6, Grype scan of every image, `pnpm audit --prod`. Built (T-09): upgrade from main as of 7 days ago; resilience restarts Redis, stops the worker while an order is placed and drops DB connections (Postgres is in memory, so not restarted); Grype and audit fail on critical only, lower findings are in the log |
| `deploy-check.yml` (new) | after a staging deploy (repository_dispatch from Dokploy if its webhook can call GitHub — to be checked first), every 30 min, manual | L9 read-only checks on staging; on failure, a red run and a Telegram alert to the staff group. Built (T-10): every 30 min and manual only (Dokploy can't call GitHub's dispatch APIs); targets in the `STAGING_TARGETS` variable; Telegram only if its secrets are set |
| `release-check.yml` (new) | manual by the owner (input: production URLs) | L9 against production, read-only. Built (T-11): inputs category, API and shop URLs (https only), optional publishable key |
| `medusa-update-check.yml` | existing | unchanged |

### 5.2 Rules that stay
- `ci-ok` stays the **only** required check, so the `protect main` ruleset doesn't change. A skipped job (app not affected) counts as passing; a failed or cancelled one fails `ci-ok`.
- `main` always runs the full set (no affected-only), so `main` never misses a break.
- Dokploy keeps deploying staging from `main` through watch paths; production moves only when the owner moves `release/*`. CI never deploys production and never touches `release/*`.

### 5.3 Speed in CI
- Standard runners are 4 vCPU / 16 GB: a stack + 2 Playwright workers per job; one category per job, categories in parallel.
- Caches: pnpm store (existing), Docker layers (`cache-from/to: type=gha` with buildx), Playwright browsers (`~/.cache/ms-playwright` keyed by the Playwright version), `.next/cache`.
- Images are built once per run per app and passed to later jobs (as an artifact or through the GitHub container registry for this repo), instead of rebuilt by each job.
- Fast Postgres (§4.3) in `http-tests` and `stack-smoke`.
- `cancel-in-progress` (existing) stops superseded runs.

### 5.4 Reports
- Playwright HTML report and traces, compose logs, k6 summary and Grype results uploaded as artifacts (7 days; 30 for nightly).
- A short summary table in the run's summary page (`$GITHUB_STEP_SUMMARY`): layer, category, pass/fail, time.
- Nightly failure → one GitHub issue (updated, not duplicated) labeled `nightly`.

## 6. Files this adds

```
scripts/test/affected.sh        # changed apps from a git diff (local + CI)
scripts/test/run.sh             # local orchestrator: picks layers, parallelism from Kiri's CPU/memory
scripts/test/stack-smoke.sh     # L4
scripts/test/upgrade.sh         # L6
scripts/test/resilience.sh      # L7 (k6 script in e2e/load/)
scripts/test/deploy-check.sh    # L9
<category>/docker-compose.test.yml   # no host ports, fast Postgres, built images by tag
e2e/                            # Playwright project (own package.json + lockfile, exact pins)
  playwright.config.ts          # projects: desktop, phone; workers from env
  fixtures/                     # stack URLs, test customer, API helpers
  <category>/*.spec.ts
.github/workflows/nightly.yml, deploy-check.yml, release-check.yml
```
`e2e/` is a test-only package: no app imports it and no image includes it.

## 7. What stays the same
DEV_FLOW Gates 1–5 and their numbers; the evidence and fix-cycle rules; `verify.sh` and `guard.sh` as the entry points (new layers are called from them or next to them); one lockfile per app; exact pins; no changes to Medusa core tables or app code just to make tests pass.

## 8. Rollout (one PR each; each PR measured before/after)

| # | PR | Done when |
|---|---|---|
| T-01 | Speed basics: pnpm cache mounts in Dockerfiles, fast test Postgres (Kiri + CI), `VERIFY_HTTP_PARALLEL`, wholesale in 2 parts, builder benchmark | numbers recorded in TASKS; CI ≤ 7 min |
| T-02 | `affected.sh` + affected-only PR CI (`changes` job) | docs-only PR < 1 min; one-app PR ≤ 5 min |
| T-03 | `docker-compose.test.yml` + `stack-smoke.sh` for **ecommerce**; CI job | green 10 runs in a row locally and in CI |
| T-04 | Stack smoke for the other five categories | same |
| T-05 | Playwright setup + ecommerce `@smoke` journeys (desktop + phone + axe) | same; trace on failure |
| T-06 | E2E for the other categories and admin widgets (a: shop copies + admin; b: booking, wholesale; c: apps, portals, accessibility fixes; d: admin widget saves) | same |
| T-07 | `upgrade.sh` + CI job on migration / upgrade PRs | catches a deliberately unsafe test migration |
| T-08 | `run.sh` local orchestrator with Kiri budget; DEV_FLOW quick reference updated | one command runs L0–L5 for a category |
| T-09 | `nightly.yml`: full E2E, upgrade, resilience, k6, Grype, audit; issue on failure | 7 nights green or failures triaged |
| T-10 | `deploy-check.sh` + `deploy-check.yml` for staging (after checking how Dokploy can notify GitHub) | a staging deploy triggers it |
| T-11 | `release-check.yml` for production (read-only) | owner runs it once |
| T-12 | Docs: DEV_FLOW (new layers in Gate 3/4 and §10), category READMEs, MEDUSA_SKILL for any test-runner facts | skill check §7.1 |

## 9. Decisions for the owner
1. Approve the layers and rollout order, or reorder (suggestion: T-01 and T-02 first, they pay off at once).
2. Nightly time (suggested 03:00 Phnom Penh) and whether a nightly failure should also alert the Telegram staff group.
3. Can Dokploy call a GitHub webhook after a staging deploy? If not, `deploy-check` runs every 30 minutes only.
4. Playwright browsers: Chromium only (fast, suggested) or also WebKit for iPhone Safari (slower, catches Safari-only bugs) in nightly.
5. Pushing test images to GitHub's container registry for reuse between jobs (needs `packages: write` for CI), or rebuilding with layer cache (simpler, a bit slower).
