# Marketplace — `marketplace/`

> **Vendors sell their own products.** Code done — Phase 6 (exit P6-13 waits for the owner's staging run). Scope: [BUILD_PLAN.md §9.6](../BUILD_PLAN.md).
>
> `backend/` and `storefront/` are a **full copy of Ecommerce** (owner 2026-11-12, TASKS F-072); the vendor features are added task by task (P6-01 onwards). `vendor-portal/` is a Next.js app copied from Reseller's seller portal (P6-09). Local stack: `docker-compose.local.yml` (backend, worker, storefront, vendor portal).

**Staging:** step-by-step setup from zero on `medusa-platform`, with a *Fast path* at the top: [`DOKPLOY_STAGING.md`](./DOKPLOY_STAGING.md) (TASKS P6-13). The staging runbook names the project `marketplace-staging` and the services `marketplace-*`; the table below uses the production names.

This folder is **one complete category**. Copy the whole folder's setup into one Dokploy project and every piece deploys on its own.

```
marketplace/
├── README.md                <- this guide
├── docker-compose.local.yml <- local stack (Kiri)
├── backend/                 Medusa server + worker
│   ├── Dockerfile
│   ├── docker-entrypoint.sh
│   └── .env.example
├── storefront/              customer storefront
│   ├── Dockerfile
│   └── .env.example
└── vendor-portal/           vendor portal
    ├── Dockerfile
    └── .env.example
```

## Dokploy project: `marketplace`

| Service | Type | Build Path | Port → example domain | Env source |
|---|---|---|---|---|
| `marketplace-postgres` | Dokploy **PostgreSQL** | — | — | database `marketplace` |
| `marketplace-redis` | Dokploy **Redis** | — | — | — |
| `marketplace-backend` | Application (Dockerfile) | `/` (Docker File `marketplace/backend/Dockerfile`) | 9000 → `api.example.com` | `backend/.env.example`, `MEDUSA_WORKER_MODE=server`, `ORDER_ACCESS_SECRET` (= the storefront's) |
| `marketplace-worker` | Application (Dockerfile) | `/` (Docker File `marketplace/backend/Dockerfile`) | none | same env + worker overrides |
| `marketplace-storefront` | Application (Dockerfile) | `/` (Docker File `marketplace/storefront/Dockerfile`) | 8000 → `shop.example.com` | `storefront/.env.example` (build args + runtime); runtime `ORDER_ACCESS_SECRET` (`openssl rand -hex 32`, same value as the backend: guest order details, `packages/medusa-core/src/api/order-access.ts`) |
| `marketplace-vendor-portal` | Application (Dockerfile) | `/` (Docker File `marketplace/vendor-portal/Dockerfile`) | 3000 → `vendors.example.com` | `vendor-portal/.env.example` (runtime; build args optional) |

Every application uses **Build** tab → **Builder: Dockerfile** with **Build Path `/`**, **Docker File** `marketplace/<app>/Dockerfile` and **Docker Context Path** `.` (the repo root, since SC-1: the apps are in the root pnpm workspace; paths relative to the repo root, F-011), and **watch paths** `marketplace/<app>/**` plus the root `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, so a change to one app never redeploys another; a Medusa catalog change redeploys all of them. The "Build Path" column above is the app folder, not the Dokploy Build Path field.

### Shared core and release branches (plan §4–§5)

**Build from the repo root.** Marketplace moved in its SC-1 PR (`docs/TASKS.md` → *Shared core*). For each app (`backend`, `storefront`, `vendor-portal`) and the worker, in Dokploy:
- **Repository:** `medusa-platform` (Source tab → Provider: GitHub; Branch `main`). Projects created for the old `medusa-apps` repo get no changes from this repo until this is switched; if the repo isn't in the dropdown, give the Dokploy GitHub App access to it first (GitHub → Settings → Applications → Installed GitHub Apps → Configure → Repository access).
- **Docker File:** `marketplace/<app>/Dockerfile` (unchanged).
- **Docker Context Path:** `.` (the repo root) instead of `marketplace/<app>`.
- **Watch Paths:** `marketplace/<app>/**` (the worker: `marketplace/backend/**`) plus `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` (the root files of the workspace). Since SC-2 (PayWay moved into the core) the backend and the worker also watch `packages/medusa-core/**`; since F-114 also `packages/kh-locations/**` (backends and storefront, plan §4.6).
- **When to switch:** once that app's SC-1 PR is green, change these fields and save **without** redeploying; then the PR merges and staging builds with the new fields. If a build fails, set the fields back and redeploy: the old image keeps running until then.

**Staging and production branches** (SC-3, before this category's first production deploy):
- **Staging** apps keep **Branch `main`**: every merge redeploys the changed apps.
- **Production** apps use **Branch `release/marketplace`**, Trigger **On Push**. Only you move it; Claude never does.
- **Release** (after checking staging), from your own terminal:
  ```bash
  git fetch origin && git push origin origin/main:refs/heads/release/marketplace
  ```
  To release an older checked commit instead, put its hash in place of `origin/main`.
- **Release order** (plan §8.2, D15): a change that reaches several categories (Medusa, pnpm, Node, the core) goes to production Ecommerce → POS → the other four, one at a time, the next after 24 hours of a clean run.
- **Optional record:** tag each release too, e.g. `git tag marketplace-<yyyy-mm-dd> origin/release/marketplace && git push origin marketplace-<yyyy-mm-dd>`. Dokploy still follows the branch; the tag is only a readable history.
- **Rollback:** move the branch back to the previous release, then run any `db:rollback` the release notes need (plan §8.2):
  ```bash
  git push --force origin <previous commit>:refs/heads/release/marketplace
  ```
  The previous commit is in the production app's **Deployments** tab, or in `git log origin/release/marketplace`.
- **GitHub protection** (once, SC-3): **Settings → Rules → Rulesets → New branch ruleset**, target `release/*`, turn on **Restrict updates**, **Restrict deletions** and **Block force pushes**, and add yourself to the **bypass list**, so only you can release and roll back.

## Deploy order (first time)

1. Create `marketplace-postgres` and `marketplace-redis`.
2. Deploy `marketplace-backend` (server). Migrations run on start. Check `https://api.example.com/health`.
3. Create the first admin user from the backend's Dokploy terminal:
   `docker-entrypoint.sh medusa user -e you@example.com -p <password>`
4. In the same terminal, run the Cambodia seed: `docker-entrypoint.sh medusa exec ./src/scripts/seed.js`. It sets the store to USD (default) + KHR and adds the Cambodia region, the Phnom Penh stock location and delivery, on Medusa's first-boot **Default Sales Channel**. Then in the admin: **Settings → Publishable API Keys** → the one key must list exactly that one channel → copy its `pk_…`. (The optional demo `seed-initial-data.js` keeps the default currency since F-101; on an older staging that ran it, set USD as default and add KHR back in **Settings → Store**.)
5. Deploy `marketplace-worker` (same Build Path, worker overrides).
6. Put the publishable key and backend URL into the storefront's **Build arguments**, then deploy `marketplace-storefront`.
7. Deploy `marketplace-vendor-portal` with runtime `COOKIE_SECRET` (its own, `openssl rand -hex 32`), `MEDUSA_BACKEND_URL` and `SHOPPER_IP_SECRET` (the backend's); no build args needed.
8. Set the final domains in the backend CORS variables (`VENDOR_CORS` = the portal's origin, also added to `AUTH_CORS`), set `VENDOR_PORTAL_URL` to the portal's URL, and redeploy the backend and the worker (the worker sends the emails).

After the first deploy, every service can be redeployed, rebuilt or rolled back **independently**.

## How the pieces connect

- All clients reach the backend only over HTTP and share no code, files or build with it. The one shared client package is the Cambodian place list, `packages/kh-locations` (plan §4.6; no Medusa, Node or server code).
- Backend CORS must list each client domain:
  - `STORE_CORS` = storefront domain
  - `ADMIN_CORS` = backend/admin domain
  - `AUTH_CORS` = every domain where someone logs in
  - `VENDOR_CORS` = vendor portal domain (custom `/vendors/*` routes); the portal's origin also goes in `AUTH_CORS`
- `VENDOR_PORTAL_URL` = the portal's public URL, for the links in vendor emails (confirm email, reset password); empty = the first `VENDOR_CORS` origin.
- The storefront reaches the backend through the public `NEXT_PUBLIC_MEDUSA_BACKEND_URL` (build-time). Runtime `MEDUSA_BACKEND_URL` can be the backend's **internal** Dokploy hostname once starter change 6 in BUILD_PLAN.md §7.2 is applied (faster, private; copy the exact name Dokploy shows for the service, it may carry a suffix). Build-time URLs must be **public**, because the build runs on the build server.
- `NEXT_PUBLIC_*` values are baked in at build time. Changing one = rebuild that client.

## Customer safety (TASKS P1-23 – P1-26)

- **Sign-in limits:** per IP (sign-in 20, sign-up 10, forgot password 10 a minute) and per account (10 wrong passwords lock that email for 15 minutes, from any IP). Set the same `SHOPPER_IP_SECRET` on the backend and every client that signs people in, or all shoppers share one limit.
- **Block a customer:** admin → Customers → a customer → **Access** card → Block (staff-only reason, optional end date) or Unblock. A blocked customer can't sign in, use a session they already have, open a new account or check out, also as a guest with the same email. **Blocked customers** above the customer list shows who is blocked.
- **Customer sign-in tools** (P1-26): the customer page's **Sign-in** card shows how they sign in (email and password, Google, or guest) and whether the email is verified; **Send password reset** emails them a reset link, **Mark email verified** confirms it by hand. A customer with orders can't be deleted (block them instead); one without orders can.
- **Attack alerts:** the staff Telegram group gets one message per IP or account every 30 minutes when a limit or a lockout triggers.
- **Sign in with Google** (P1-20, optional): set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` (`https://<storefront>/api/auth/google/callback`) on the backend and worker, and build the storefront with `NEXT_PUBLIC_GOOGLE_SIGN_IN=true`. Use one Google client per business and environment (its consent screen shows this shop's name). Steps: `ecommerce/DOKPLOY_STAGING.md` "Sign in with Google".

## Shop cache

The store's product lists are cached in Redis for 60 seconds (`medusa-config.ts`, F-262). Product events clear them; a suspend or reactivate clears them directly. An empty list has no tags, so only the 60 seconds clear it: a product approved a moment ago can take up to a minute to show.

## Independence rules

- Shared backend code comes only from `packages/medusa-core` (plan §4–§5); this category's own code stays here, and its clients never use the core. The Cambodian place list comes from the client-safe package `packages/kh-locations` (plan §4.6), used by the backend's admin address widgets and the storefront's address picker.
- This project has its **own** Postgres and Redis. Never point two businesses at the same database.
- A second business of the same type = a second Dokploy project built from the same folder, with its own env.
- To add another category's features to this business (e.g. POS for a marketplace), add that module to **this** backend; do not deploy a second backend.

## Tests

All test layers are in `docs/TEST_STRATEGY.md`; the commands in `docs/DEV_FLOW.md` (quick reference).

- A local copy of the Dokploy staging (all six services, stand-ins for PayWay, Resend, Telegram, Turnstile and Google): `scripts/staging-local.sh marketplace up`, then `... e2e` (`docs/STAGING_LOCAL.md`).
- Everything for this category on your machine (Kiri): `scripts/test/run.sh marketplace` (`--upgrade` adds the upgrade test).
- One layer: `scripts/test/stack-smoke.sh marketplace`, `scripts/test/e2e.sh marketplace` (browser tests in `e2e/marketplace/`), `scripts/test/upgrade.sh marketplace`, `scripts/test/resilience.sh marketplace`, `scripts/test/load.sh marketplace`. The test stack is `docker-compose.test.yml` in this folder.
- CI tests this category when a PR touches it; the nightly run tests it every night.
- After a deploy: `scripts/test/deploy-check.sh <api-url> <shop-url> [publishable-key]` (read-only). GitHub runs it on staging every 30 minutes (`STAGING_TARGETS` variable) and on production when the owner starts `release-check`.
