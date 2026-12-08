# Local staging (Dokploy staging on your Mac)

A copy of a category's Dokploy **staging** project that runs on Kiri, so the runbook's setup and checks can be tried, and the browser tests run against it, before (or without) touching the real server. Wholesale is first (`wholesale/DOKPLOY_STAGING.md`); other categories follow one at a time by adding `staging-local/<category>/`.

It is a **tool for finding problems early**, not a replacement for the real staging: see *What it cannot show* below.

## Use it

```bash
scripts/staging-local.sh wholesale up                 # build, start, seed (about 1 minute warm, 10 cold)
scripts/staging-local.sh wholesale creds              # the URLs and the admin login
scripts/staging-local.sh wholesale e2e                # all of e2e/wholesale, desktop + phone
scripts/staging-local.sh wholesale e2e wholesale/admin.spec.ts --project=desktop   # a part of it
scripts/staging-local.sh wholesale redeploy storefront   # one service rebuilt; the others stay up
scripts/staging-local.sh wholesale status | logs backend | check
scripts/staging-local.sh wholesale down               # stop, keep the data (volumes) and env files
scripts/staging-local.sh wholesale reset              # stop and delete data, env files, certificates
```

Docker is **Kiri only** (`~/.kiri/bin/docker --context kiri`); one stack at a time (the script lists other running containers). If an image can't be unpacked, the script restarts the Kiri daemon once (`launchctl kickstart -k gui/$(id -u)/dev.kiri.daemon`).

| What | Where |
|---|---|
| Shop | `https://shop.wholesale.localhost` |
| Admin | `https://api.wholesale.localhost/app` (`admin@staging-local.test`, password in `staging-local/wholesale/secrets.env`) |
| Mail sent by the shop | `https://mail.wholesale.localhost` (Mailpit) |
| PayWay stand-in | `https://payway.wholesale.localhost` |

`*.localhost` resolves to your Mac by itself; Traefik listens on ports 80 and 443 (change them with `STAGING_HTTP_PORT` / `STAGING_HTTPS_PORT` if taken, then the URLs need the port).

## What is in it

Services as in the runbook: `postgres`, `redis` (named volumes), `backend` (the same `wholesale/backend/Dockerfile`; migrations by `docker-entrypoint.sh`; the runbook's health check), `worker` (`MEDUSA_WORKER_MODE=worker`, `RUN_MIGRATIONS=false`, starts only after the backend is healthy), `storefront` (`NEXT_PUBLIC_*` as build args; the runbook's `/favicon.ico` health check). Around them:

- **Traefik** terminates HTTPS and routes the hostnames, like Dokploy's. Inside the Docker network the same names reach Traefik (network aliases), so the shop's server, the backend and the browser tests use the same `https://` URLs a visitor does.
- **Mailpit** receives the shop's mail. **Resend stand-in** (`staging-local/stubs/resend-stub.mjs`): the shared core's Resend provider posts to the fixed address `https://api.resend.com/emails` (no base-URL option; `packages/medusa-core/src/lib/resend/service.ts`), so Traefik answers for that name too, and the backend and worker trust the stack's own CA through `NODE_EXTRA_CA_CERTS`. The stand-in turns each request into a message in Mailpit. The backend runs with a fake `RESEND_API_KEY`, so the real Resend code path is the one tested.
- **PayWay stand-in** (`staging-local/stubs/payway-stub.mjs`): answers the four calls `packages/medusa-core/src/lib/payway/client.ts` makes (purchase page, check transaction, close transaction, refund) with the documented response shapes, shows a page with **Approve** and **Decline** buttons, and sends the signed callback to `/hooks/payment/payway_payway`. It does not verify hashes or the refund's RSA payload (it has no ABA key); the backend gets a locally made RSA public key so its refund code runs.
- **HTTPS**: mkcert is not used (it installs a root CA in the system trust store, which is a system security setting and the owner's call). The script makes its own CA and certificate with `openssl` (`staging-local/wholesale/certs/`, git-ignored). The Mac does not trust it: a browser shows a warning (accept it), `curl` needs `-k`; the containers trust it, and Playwright ignores HTTPS errors (`E2E_TARGET=staging-local`).
- **Env files**: `staging-local/wholesale/<service>.env`, made from the committed `<service>.env.example` at the first `up` (`{{SECRET:NAME}}` becomes `openssl rand -hex 32`, kept in `secrets.env`). All are git-ignored; real secrets never go in. `scripts/staging-local/check-env.sh` fails if a variable the runbook lists (backend, worker, storefront build and runtime) is missing from them; `up` runs it.
- **Seed** (runbook Step 3): admin user; `staging-local/wholesale/seed/staging-seed.js` does what the runbook does by hand in the admin (USD and KHR currencies, region `Cambodia` / `kh`, a Phnom Penh stock location with one shipping option, five products with USD prices); then `seed-b2b.js demo-pricing` (the Wholesale channel and its publishable key, Gold and Silver tiers). The key goes into the storefront's build args.
- Staging settings as the runbook: `WHOLESALE_REQUIRE_APPROVAL=true`, `WHOLESALE_REQUIRE_LOGIN=true`, `NEXT_PUBLIC_REQUIRE_LOGIN=true`, secure cookies (no `SESSION_COOKIE_SECURE=false`), `INVOICE_*`, `SHOPPER_IP_SECRET`, `ORDER_ACCESS_SECRET`. One deliberate difference: `CLIENT_IP_HEADER=x-test-ip` on the backend (the runbook leaves it empty), so the browser tests can make many buyers from one address; the per-IP limits themselves are tested with that header.

## Browser tests against it

`e2e/playwright.config.ts` switches on `E2E_TARGET=staging-local` (the script sets it): HTTPS errors ignored, `*.localhost` mapped to Traefik. The shared specs (`e2e/wholesale/*.spec.ts`) take the country, SKU and currency from `E2E_COUNTRY` / `E2E_SKU` / `E2E_CURRENCY` (default: the test stack's Europe demo), so the same files run on `scripts/test/e2e.sh wholesale` and on the local staging. `e2e/wholesale/staging-local.spec.ts` needs Mailpit, the PayWay stand-in or HTTPS and is skipped elsewhere.

| Scenario | Spec |
|---|---|
| Static pages, browse, category, search | `pages.spec.ts` |
| CSV quick order, join code on the account page, cart locked during approval | `pages.spec.ts` |
| Accessibility: sign-up, account, orders (plus the earlier scans) | `pages.spec.ts` and the older specs |
| Admin approves and suspends a company; Companies, Approvals, Quotes pages | `admin.spec.ts` |
| Capture a net-terms payment; cancel and refund | `admin.spec.ts` |
| Reset email in Mailpit, link works once | `staging-local.spec.ts` |
| PayWay via the stand-in: approve, return page, decline | `staging-local.spec.ts` |
| HTTPS: CORS, cookies (Secure, HttpOnly, SameSite), headers, http to https, `/admin/*` 401 | `staging-local.spec.ts` |
| Runbook Step 7 and 8.B (health, `/app`, guest refused, shop name, block, lockout) | `staging-local.spec.ts` |
| Each service redeployed alone; shop up before the backend has migrated | by hand, below |

### By hand: independence

`scripts/staging-local.sh wholesale redeploy <service>` rebuilds one service and prints which other containers were touched (none may be). To see the shop before the backend has migrated: `reset`, then start only `postgres redis traefik storefront` with `docker compose` and open the shop: it must answer (a clear error page, not a hang), then `up` and reload.

## What it catches

- Env lists that drifted from the runbook (`check-env.sh`), a wrong URL or secret name between services, the `https` scheme, cookies and CORS, a build that only works with a dev env.
- Order of start (worker after the backend), migrations on an empty database, the seed steps in order, the publishable key reaching the shop's build.
- Flows that need the outside services' contracts (Resend request shape, PayWay purchase, callback, check, refund) without the real services.
- Findings of this kind are in `docs/TASKS.md` (F-249 and later).

## What it cannot show (needs the real Dokploy)

- **Auto-deploy and watch paths**: the GitHub App delivery, "On Push", whether a push redeploys only the apps whose paths changed (F-019). Here `redeploy` is manual.
- **Docker Swarm behaviour**: `Start First`, rollback on a failed deploy, update config, replicas. Compose is not Swarm.
- **Build speed and cache** on the real server (here: Kiri's cache, your Mac's CPU), and memory limits.
- **Real secrets and accounts**: a real Resend domain (SPF/DKIM, deliverability, the 10 s timeout under load), real PayWay sandbox rules ("wrong domain", IP allow list, QR, real hashes, the RSA refund payload), S3 storage.
- **Public callbacks**: PayWay reaching the backend from the internet, Let's Encrypt certificates, DNS, a trusted certificate chain, HSTS, Cloudflare or another proxy in front (`CLIENT_IP_HEADER`).
- **Dokploy itself**: terminal tab, env UI quirks (F-020, F-021), backups to S3 and the restore test, notifications.

## Adding a category

Copy `staging-local/wholesale/` to `staging-local/<category>/`, adapt `compose.yml` (services, ports), `*.env.example`, `category.sh` (`SERVICES`, `HOSTS`, `cat_seed`, `cat_e2e_env`) and the traefik routes; `scripts/staging-local/check-env.sh <category>` reads that category's runbook.
