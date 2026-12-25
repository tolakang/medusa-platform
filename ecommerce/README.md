# Ecommerce — `ecommerce/`

> **Direct-to-consumer online store for Cambodia.** Phase 1 built and running on staging; production deploy is TASKS P1-08. Scope: [BUILD_PLAN.md §9.1](../BUILD_PLAN.md).
>
> Features: ABA PayWay checkout, Cambodian addresses (province/district lists, postal codes), phone-first contact with optional email and Telegram, order emails (Resend), staff and customer Telegram updates, S3 file storage, admin upload limits, storefront cache refresh, daily database backups.

This folder is **one complete category**: one Dokploy project, each app built from the repo root (Docker Context Path `.`) and deployed on its own.

```
ecommerce/
├── README.md                <- this guide
├── backend/                 Medusa server + worker
│   ├── Dockerfile
│   ├── docker-entrypoint.sh
│   └── .env.example
└── storefront/              customer storefront
    ├── Dockerfile
    └── .env.example
```

## Dokploy project: `ecommerce`

| Service | Type | Build Path | Port → example domain | Env source |
|---|---|---|---|---|
| `ecommerce-postgres` | Dokploy **PostgreSQL** | — | — | database `ecommerce` |
| `ecommerce-redis` | Dokploy **Redis** | — | — | — |
| `ecommerce-backend` | Application (Dockerfile) | `/ecommerce/backend` | 9000 → `api.example.com` | `backend/.env.example`, `MEDUSA_WORKER_MODE=server`, `ORDER_ACCESS_SECRET` (= the storefront's) |
| `ecommerce-worker` | Application (Dockerfile) | `/ecommerce/backend` | none | same env + worker overrides |
| `ecommerce-storefront` | Application (Dockerfile) | `/ecommerce/storefront` | 8000 → `shop.example.com` | `storefront/.env.example` (build args + runtime); runtime `ORDER_ACCESS_SECRET` (`openssl rand -hex 32`, same value as the backend: guest order details, `packages/medusa-core/src/api/order-access.ts`) |

Every application uses **Build** tab → **Builder: Dockerfile** with **Build Path `/`**, **Docker File** `ecommerce/<app>/Dockerfile` and **Docker Context Path** `.` (the repo root, since SC-1: both apps are in the root pnpm workspace; paths relative to the repo root, F-011), and **watch paths** `ecommerce/<app>/**` plus the root `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, so a change to one app never redeploys the other; a Medusa catalog change redeploys both. The "Build Path" column above is the app folder, not the Dokploy Build Path field.

### Shared core and release branches (plan §4–§5)

**Build from the repo root.** Ecommerce moved in its SC-1 PR (`docs/TASKS.md` → *Shared core*). For each app (`backend`, `storefront`) and the worker, in Dokploy:
- **Repository:** `medusa-platform` (Source tab → Provider: GitHub; Branch `main`). Projects created for the old `medusa-apps` repo get no changes from this repo until this is switched; if the repo isn't in the dropdown, give the Dokploy GitHub App access to it first (GitHub → Settings → Applications → Installed GitHub Apps → Configure → Repository access).
- **Docker File:** `ecommerce/<app>/Dockerfile` (unchanged).
- **Docker Context Path:** `.` (the repo root) instead of `ecommerce/<app>`.
- **Watch Paths:** `ecommerce/<app>/**` (the worker: `ecommerce/backend/**`) plus `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` (the root files of the workspace). Since SC-2 (PayWay moved into the core) the backend and the worker also watch `packages/medusa-core/**`; since F-114 also `packages/kh-locations/**` (backends and storefront, plan §4.6).
- **When to switch:** once that app's SC-1 PR is green, change these fields and save **without** redeploying; then the PR merges and staging builds with the new fields. If a build fails, set the fields back and redeploy: the old image keeps running until then.

**Staging and production branches** (SC-3, before this category's first production deploy):
- **Staging** apps keep **Branch `main`**: every merge redeploys the changed apps.
- **Production** apps use **Branch `release/ecommerce`**, Trigger **On Push**. Only you move it; Claude never does.
- **Release** (after checking staging), from your own terminal:
  ```bash
  git fetch origin && git push origin origin/main:refs/heads/release/ecommerce
  ```
  To release an older checked commit instead, put its hash in place of `origin/main`.
- **Release order** (plan §8.2, D15): a change that reaches several categories (Medusa, pnpm, Node, the core) goes to production Ecommerce → POS → the other four, one at a time, the next after 24 hours of a clean run.
- **Optional record:** tag each release too, e.g. `git tag ecommerce-<yyyy-mm-dd> origin/release/ecommerce && git push origin ecommerce-<yyyy-mm-dd>`. Dokploy still follows the branch; the tag is only a readable history.
- **Rollback:** move the branch back to the previous release, then run any `db:rollback` the release notes need (plan §8.2):
  ```bash
  git push --force origin <previous commit>:refs/heads/release/ecommerce
  ```
  The previous commit is in the production app's **Deployments** tab, or in `git log origin/release/ecommerce`.
- **GitHub protection** (once, SC-3): **Settings → Rules → Rulesets → New branch ruleset**, target `release/*`, turn on **Restrict updates**, **Restrict deletions** and **Block force pushes**, and add yourself to the **bypass list**, so only you can release and roll back.

## Deploy order (first time)

Full steps with every Dokploy field: [DOKPLOY_STAGING.md](./DOKPLOY_STAGING.md) (the same steps serve production, with production values).

1. Create `ecommerce-postgres` and `ecommerce-redis` (runbook §1).
2. Deploy `ecommerce-backend` (server) with the core **and Phase 1** variables (runbook §2.5). Migrations run on start. Check `https://api.example.com/health`.
3. Create the first admin user from the backend's Dokploy terminal:
   `docker-entrypoint.sh medusa user -e you@example.com -p <password>`
4. Seed the Cambodia shop data: `docker-entrypoint.sh medusa exec ./src/scripts/seed.js` (region, USD default + KHR, stock location, delivery option; safe to re-run). It reuses the store, sales channel and **publishable API key** Medusa creates on first boot: copy that key (`pk_…`) from admin → Settings → Publishable API Keys. Optional demo data: `seed-initial-data.js`, then `seed-demo-products.js` (runbook §2.10).
5. Deploy `ecommerce-worker` (same image, worker overrides, the same Phase 1 variables; runbook §3).
6. Put the publishable key, backend URL, `NEXT_PUBLIC_DEFAULT_REGION=kh` and the other build args (runbook §4.2) into the storefront's **Build arguments**, set `REVALIDATE_SECRET`, then deploy `ecommerce-storefront` (runbook §4).
7. Set the final domains in the backend CORS variables and redeploy the backend.
8. Go-live steps (runbook §8): add **payway** to the Cambodia region, ask ABA to whitelist the hosts and server IP, register the customer bot's Telegram webhook, test one order end to end.
9. Database backups and one restore test (runbook §7).
10. Smoke test (runbook §9), and again after every later deploy, staging first.

After the first deploy, every service can be redeployed, rebuilt or rolled back **independently**.

## Staging project: `ecommerce-staging` (decision D6)

Setup from zero and full reference: **[DOKPLOY_STAGING.md](./DOKPLOY_STAGING.md)** (starts with a *Fast path*; Dokploy field names, every variable, health checks, rollback test, backups, alerts).

Staging is a **second Dokploy project** built from this same repo — never a
second environment inside the production project:

| Production | Staging |
|---|---|
| project `ecommerce` | project `ecommerce-staging` |
| `ecommerce-postgres`, `ecommerce-redis` | its **own** Postgres and Redis (never the production ones) |
| `api.example.com`, `shop.example.com` | `api.staging.example.com`, `shop.staging.example.com` |
| production S3 bucket | its own bucket, or a `staging/` prefix (`S3_FILE_URL`, `S3_IMAGE_HOSTNAME` point at it) |
| live ABA PayWay (`PAYWAY_API_URL=https://checkout.payway.com.kh`), real email sender, real bots | PayWay sandbox (`PAYWAY_API_URL` empty), its own bots and backup prefix |

Same Build Paths, same watch paths, same `Dockerfile`s, same `.env.example`
keys — only the values differ. Deploy order is the one above, including the
manual admin user, the `seed.js` step and the publishable key (the key differs per project, so the
storefront's build-time arguments differ too).

Use it for the phase exit checklist: deploy the whole category to staging,
redeploy each app alone, roll one back, then promote the same commit to
production with the §5 runbook (backup first, one server replica while
migrating).

## How the pieces connect

- All clients reach the backend only over HTTP. Clients share no code; backends share only `packages/medusa-core`.
- Backend CORS must list each client domain:
  - `STORE_CORS` = storefront domain
  - `ADMIN_CORS` = backend/admin domain
  - `AUTH_CORS` = every domain where someone logs in
- The storefront reaches the backend through the public `NEXT_PUBLIC_MEDUSA_BACKEND_URL` (build-time). Runtime `MEDUSA_BACKEND_URL` can be the backend's **internal** Dokploy hostname once starter change 6 in BUILD_PLAN.md §7.2 is applied (faster, private; copy the exact name Dokploy shows for the service, it may carry a suffix). Build-time URLs must be **public**, because the build runs on the build server.
- `NEXT_PUBLIC_*` values are baked in at build time. Changing one = rebuild that client.

## Customer safety (TASKS P1-23 – P1-26)

- **Sign-in limits:** per IP (sign-in 20, sign-up 10, forgot password 10 a minute) and per account (10 wrong passwords lock that email for 15 minutes, from any IP). Set the same `SHOPPER_IP_SECRET` on the backend and every client that signs people in, or all shoppers share one limit.
- **Block a customer:** admin → Customers → a customer → **Access** card → Block (staff-only reason, optional end date) or Unblock. A blocked customer can't sign in, use a session they already have, open a new account or check out, also as a guest with the same email. **Blocked customers** above the customer list shows who is blocked.
- **Customer sign-in tools** (P1-26): the customer page's **Sign-in** card shows how they sign in (email and password, Google, or guest) and whether the email is verified; **Send password reset** emails them a reset link, **Mark email verified** confirms it by hand. A customer with orders can't be deleted (block them instead); one without orders can.
- **Attack alerts:** the staff Telegram group gets one message per IP or account every 30 minutes when a limit or a lockout triggers.
- **Sign in with Google** (P1-20, optional): set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` (`https://<storefront>/api/auth/google/callback`) on the backend and worker, and build the storefront with `NEXT_PUBLIC_GOOGLE_SIGN_IN=true`. Use one Google client per business and environment. Steps: `DOKPLOY_STAGING.md` "Sign in with Google".

## Independence rules

- Shared backend code comes only from `packages/medusa-core` (plan §4–§5); this category's own code stays here, and its clients never use the core. The Cambodian place list comes from the client-safe package `packages/kh-locations` (plan §4.6), used by the backend's admin address widgets and the storefront's address picker.
- This project has its **own** Postgres and Redis. Never point two businesses at the same database.
- A second business of the same type = a second Dokploy project built from the same repo, with its own env.
- To add another category's features to this business (e.g. POS for a marketplace), add that module to **this** backend; do not deploy a second backend.

## Tests

All test layers are in `docs/TEST_STRATEGY.md`; the commands in `docs/DEV_FLOW.md` (quick reference).

- Everything for this category on your machine (Kiri): `scripts/test/run.sh ecommerce` (`--upgrade` adds the upgrade test).
- One layer: `scripts/test/stack-smoke.sh ecommerce`, `scripts/test/e2e.sh ecommerce` (browser tests in `e2e/ecommerce/`), `scripts/test/upgrade.sh ecommerce`, `scripts/test/resilience.sh ecommerce`, `scripts/test/load.sh ecommerce`. The test stack is `docker-compose.test.yml` in this folder.
- A local copy of this category's Dokploy staging (Traefik with HTTPS, Mailpit, and stand-ins for Resend, PayWay, Telegram, Turnstile and Google sign-in; the runbook's env lists and seeds): `scripts/staging-local.sh ecommerce up`, then `... e2e` (`e2e/ecommerce/flows.spec.ts` runs on it and on the CI stack, `staging-local.spec.ts` only on it); `redeploy <backend|worker|storefront>`, `shop-before-backend`, `down`, `reset`. What it shows and cannot show: `docs/STAGING_LOCAL.md`.
- CI tests this category when a PR touches it; the nightly run tests it every night.
- After a deploy: `scripts/test/deploy-check.sh <api-url> <shop-url> [publishable-key]` (read-only). GitHub runs it on staging every 30 minutes (`STAGING_TARGETS` variable) and on production when the owner starts `release-check`.
