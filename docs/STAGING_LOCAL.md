# Local staging (Dokploy staging on your Mac)

A copy of a category's Dokploy **staging** project that runs on Kiri, so the runbook's setup and checks can be tried, and the browser tests run against it, before (or without) touching the real server. Wholesale (`wholesale/DOKPLOY_STAGING.md`), Ecommerce (`ecommerce/DOKPLOY_STAGING.md`) POS (`pos/DOKPLOY_STAGING.md`), Booking Services, Marketplace and Reseller (`<category>/DOKPLOY_STAGING.md`) are done: all six categories, see the table at the end. A new category is added by adding `staging-local/<category>/`.

It is a **tool for finding problems early**, not a replacement for the real staging: see *What it cannot show* below.

## Use it

```bash
scripts/staging-local.sh wholesale up                 # build, start, seed (about 1 minute warm, 10 cold)
scripts/staging-local.sh wholesale creds              # the URLs and the admin login
scripts/staging-local.sh wholesale e2e                # all of e2e/wholesale, desktop + phone
scripts/staging-local.sh wholesale e2e wholesale/admin.spec.ts --project=desktop   # a part of it
scripts/staging-local.sh wholesale redeploy storefront   # one service rebuilt; the others stay up
scripts/staging-local.sh wholesale status | logs backend | check
scripts/staging-local.sh wholesale shop-before-backend  # the shop deployed first, then the backend (resets the data)
scripts/staging-local.sh wholesale down               # stop, keep the data (volumes) and env files
scripts/staging-local.sh wholesale reset              # stop and delete data, env files, certificates
```

A stack's database and Redis live in named volumes, and its env files and secrets in `staging-local/<category>/`. Starting a stack from a second checkout (a worktree) whose env files are not made yet, while the volumes of the first still exist, makes a new random database password that does not match the old volume: the backend stops with `password authentication failed`. Run `scripts/staging-local.sh <category> reset` first (or copy the first checkout's `*.env`, `secrets.env` and `certs/`).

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

## Ecommerce

Same layout (`staging-local/ecommerce/`, hosts `shop`, `api`, `mail`, `payway` under `ecommerce.localhost`), `scripts/staging-local.sh ecommerce up|redeploy <backend|worker|storefront>|e2e|shop-before-backend|down|reset|creds|status|logs <service>`. Runbook: `ecommerce/DOKPLOY_STAGING.md`. Differences from Wholesale:

- **Seed** is the runbook's own: admin user, `seed.js`, `seed-initial-data.js`, `seed-demo-products.js` (the data the CI stack uses), then ABA PayWay added to the Cambodia region (runbook 8.2.2, done through the admin API), the customer bot's webhook (8.3), and the publishable key of the seed's Default Sales Channel into the shop's build args.
- **More outside services**, all in one stand-in (`staging-local/stubs/outside-stub.mjs`, Traefik aliases for the real names; none has a base-URL option, F-251): **Telegram** (`api.telegram.org`: keeps every message; `GET https://api.telegram.org/__telegram/messages` lists them), **Cloudflare Turnstile** (`challenges.cloudflare.com`: a widget that solves at once, and `siteverify`), **Sign in with Google** (`accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`: a page where you type the email, a signed `id_token`, the key set). CAPTCHA, Google and both bots are therefore ON, as in the runbook's go-live (8.3, 8.8, 8.9): scripted calls to sign-in, sign-up and reset send `x-captcha-token`.
- **Two deliberate differences** from the runbook, for the browser tests: `CLIENT_IP_HEADER=x-test-ip` on the backend, worker and shop (the runbook leaves it empty), so each test worker is its own visitor for the per-IP limits (the limits themselves are tested with that header).
- **Env check**: `scripts/staging-local/check-env.sh ecommerce` reads runbook 2.5 (both blocks), 3.2, 4.2 and 4.3.

| Scenario | Spec |
|---|---|
| Browse, store search, header search, product / category / collection / unknown 404 | `flows.spec.ts` |
| Cart quantity and remove, promotion code (valid, unknown), checkout validation | `flows.spec.ts` |
| Guest order and who may open it (browser that placed it only); phone-only checkout | `flows.spec.ts`, `shop-account.ts` (older) |
| Signed-in customer: orders list and detail (F-254), another customer gets 404 (IDOR), profile name, addresses, sign out, wishlist share | `flows.spec.ts` |
| Admin cancels an order; the customer sees it | `flows.spec.ts` |
| Accessibility and no sideways scroll: home, store, product, cart, checkout, confirmation, sign-in, sign-up, forgot password, account pages | `flows.spec.ts`, `shop.ts` |
| Sign-up verification email, reset email (link once), profile "email me a reset link", unverified account, admin verify and reset | `staging-local.spec.ts` |
| Order email to the customer, staff Telegram alert, customer bot link and webhook (secret), shipped update | `staging-local.spec.ts` |
| CAPTCHA (no token, bad token, good token on sign-in, sign-up, reset) | `staging-local.spec.ts` |
| Google: new account, existing email refused and not linked, cancel on Google's page | `staging-local.spec.ts` |
| PayWay: approve, order paid, refund and its email and staff alert; decline; return page | `staging-local.spec.ts`, `payway-return.spec.ts` |
| HTTPS: CORS, headers, http to https, cookies, `/admin/*` 401, store key, weak password, lockout, IDOR on addresses, revalidate secret | `staging-local.spec.ts` |
| Runbook 4.6, 8.6, 9.1; admin dashboard sign-in, orders and products; block and unblock a customer | `staging-local.spec.ts` |
| Each service redeployed alone; shop before backend | `redeploy`, `shop-before-backend` (the shop answers `500` on page routes until the backend exists, `/favicon.ico` stays `200`) |

**Cannot show (Ecommerce):** real Google, Telegram, Turnstile / reCAPTCHA accounts, domains and score behaviour; PayWay's real hashes, whitelist and RSA refund; Resend deliverability; S3 uploads (the runbook's 8.5; the stack has local file storage); the public callbacks (PayWay to `/hooks/payment/payway_payway`, Telegram to `/telegram/webhook`, Google's redirect URI); admin two-factor (8.10: needs an authenticator app); Khmer product content needs `add-khmer-locale.js` only on databases older than 2026-12-02. Plus everything under *What it cannot show* above.

## POS

Same layout (`staging-local/pos/`, hosts `shop`, `till`, `api`, `mail`, `payway` under `pos.localhost`), `scripts/staging-local.sh pos up|redeploy <backend|worker|storefront|pos-app>|e2e|shop-before-backend|down|reset|creds|status|logs <service>`. Runbook: `pos/DOKPLOY_STAGING.md`. Six services as in the runbook: `postgres`, `redis`, `backend`, `worker`, `storefront` (the online shop) and **`pos-app`** (the till; its health check is `/api/health`, Step 6.C). Differences from Ecommerce and Wholesale:

- **Seed** is the runbook's own (Step 3): admin user, `seed.js`, `seed-initial-data.js`, `seed-demo-products.js`; then ABA PayWay is added to the Cambodia region through the admin API (the runbook did not say so before F-255), the customer bot's webhook is set, and the publishable key goes into the shop's build args. The demo data already holds stock of `SHIRT-L-BLACK` at Phnom Penh (Step 7.A), so no stock is added by hand. `up` on a stack that kept its volumes skips the three seed scripts (`seed-initial-data.js` stops on a second run: its Europe countries are taken) and repeats only the idempotent steps.
- **The till** has its own env file (`pos-app.env`: `MEDUSA_BACKEND_URL`, its own `COOKIE_SECRET`, `SHOPPER_IP_SECRET`) and no build arguments. Runtime variables only, as Step 6.B says. `check-env.sh pos` checks the till's list against runbook Step 6.B.
- **Stand-ins** as Ecommerce: Resend, PayWay, Telegram, Turnstile (Google is not used by POS). CAPTCHA and both bots are ON, as in the runbook's go-live: scripted calls to the *customer* routes send `x-captcha-token`; the *cashier* routes have no CAPTCHA (shop tablets).
- **Deliberate differences** from the runbook, for the browser tests: `CLIENT_IP_HEADER=x-test-ip` on the backend, worker, shop **and till** (the runbook leaves it empty), so each Playwright worker is its own visitor for the per-address limits (cashier sign-up 10 a minute, sign-in 20). The limits themselves are tested with that header. `POS_APP_URL` is set (Step 2.B now lists it).
- **Browser tests** keep one signed-in cashier per worker (`e2e/lib/pos-session.ts`): the sign-up limit would stop a run that made a new cashier for every test. Tests about signing in use their own cashiers.

| Scenario | Spec |
|---|---|
| Invite and accept at the till, sign-in with the email typed in capitals (F-210), the spent code is no second login, refused sign-ins (wrong password, unknown email, an admin's login, empty fields), setup refusals (not invited, another's code, mismatch) | `till-flows.spec.ts` |
| Deactivated cashier: old token refused, sign-in refused, open till sent to sign-in; reactivation | `till-flows.spec.ts` |
| Admin "Reset link": set a new password once, link spent after use | `till-flows.spec.ts` |
| Forgot-password email in Mailpit (link host = till, once; unknown address same answer, no mail) | `staging-local.spec.ts` |
| Open shift in the browser, cart (quantity, stock limit at the scan, remove, clear and undo, unknown code), cash sale with change, card and QR not in the drawer, close with variance | `till-flows.spec.ts`, `till.spec.ts` |
| Promotion code (valid, unknown); price changes while paying (`expected_total`), UI and API; customer found or created at the till, linked to the order; offline at the scan and at the sale, retry records once | `till-flows.spec.ts` |
| API refusals: no token, an admin's or a customer's token on `/pos`, a cashier's on `/admin` and the shop; another sales channel's product, stock held elsewhere, closed shift, one open shift per register, inactive register, bad bodies; admin closes a forgotten shift | `till-flows.spec.ts`, `staging-local.spec.ts` |
| Stock (exact quantity, beyond stock refused, a retried sale counts once), refund (payment refunded, drawer expects the cash back), refund email and staff alert, order email for a sale with an email | `till-flows.spec.ts`, `staging-local.spec.ts` |
| Online shop: browse, cart, promotion, checkout, owner's order page (F-254), other customers (IDOR), account pages, wishlist, accessibility; PayWay approve and decline, "In store (POS)" not offered, Telegram button (F-252) | `shop-flows.spec.ts`, `shop.spec.ts`, `staging-local.spec.ts` |
| HTTPS: till headers, health, manifest, session cookie (Secure, HttpOnly, SameSite=Strict, sealed), `/pos` CORS, `/admin` 401, lockout and per-address limit | `staging-local.spec.ts` |
| Accessibility and layout of the till (sign-in, setup, forgot, reset, registers, sale, payment, close shift) on phone, tablet and desktop | `till-flows.spec.ts` |
| Runbook Steps 7 and 8: admin Registers, Cashiers (invite code) and Shift report pages, a till sale takes stock from the shop's location | `staging-local.spec.ts` |
| Each service redeployed alone; the shop and the till before the backend exists | `redeploy`, `shop-before-backend` (shop pages answer `500`, `/favicon.ico` `200`; the till answers `/login` and `/api/health` with `200`, because its health does not call the backend; both recover) |

**Cannot show (POS):** real PayWay (QR, cards, hashes, whitelist, the RSA refund), real Resend, Telegram and Turnstile accounts; a receipt printer, a camera barcode scanner and installing the till as an app on a real tablet; admin two-factor; the public callbacks. The shop's stock count in `/store/products` follows a till sale about 2 seconds later (cache), so a check right after the sale may need a second try. Plus everything under *What it cannot show* above.

## Booking Services

Same layout (`staging-local/booking-services/`, hosts `shop`, `providers`, `api`, `mail`, `payway` under `booking-services.localhost`), `scripts/staging-local.sh booking-services up|redeploy <backend|worker|storefront|provider-portal>|e2e|shop-before-backend|down|reset|creds|status|logs <service>`. Runbook: `booking-services/DOKPLOY_STAGING.md`. Six services as in the runbook (the provider portal is its own service, health `/login`). Differences from POS:

- **Seed** is the runbook's own (Step 3): admin user, `seed.js`, `seed-booking-demo.js` (`seed-initial-data.js` is not run, as in the runbook, so the region is Cambodia only); then ABA PayWay is added to the Cambodia region through the admin API, and both bots' webhooks are set (`telegram-set-webhook.js`, `telegram-set-staff-webhook.js`). `up` on kept volumes skips the seeds when the `haircut` product exists.
- **Stand-ins** as Ecommerce: Resend, PayWay, Telegram (two bots, one webhook per bot token), Turnstile, Google. After the stand-in is recreated its Google signing key changes, so the backend must reload it (restart the backend) before "Continue with Google" works again.
- **Deliberate differences:** `CLIENT_IP_HEADER=x-test-ip` on the backend, worker and shop, as in POS.
- **Dates:** the tests pick random days ahead (2 to 11 days; walk-ins one to twenty weeks) so a kept database never collides with an earlier run.

| Scenario | Spec |
|---|---|
| Browse every kind (service, rental, bus, event, table, package), 404 pages, cart | `flows.spec.ts` |
| Slots: closed days, opening hours, a held slot is taken and free again when the line is removed (F-260), past and night times refused | `flows.spec.ts` |
| Event tickets: no codes until paid, then one code and QR each; a table reservation takes one table | `flows.spec.ts` |
| IDOR and 401s (other customer, guest, shop key alone; admin and provider routes) | `flows.spec.ts` |
| Pay later and cancel (freed slot, no capture, second cancel refused), admin walk-in and staff cancel | `flows.spec.ts`, `staging-local.spec.ts` |
| Sign-up and reset emails in Mailpit, order email, staff Telegram, customer bot button (F-252), both webhook secrets, CAPTCHA | `staging-local.spec.ts` |
| Google sign-in, PayWay approve, decline, cancel and refund alert | `staging-local.spec.ts` |
| HTTPS: CORS for shop and portal, headers, cookies, lockout, rate limits, admin 401 | `staging-local.spec.ts` |
| Provider portal: invite, email link, sign-in, walk-in, cancel; a token reaches only its own calendar; wrong password; forgot-password mail; partner sign-up, approval, every partner page; accessibility and layout | `portal-staging.spec.ts` |
| Each service redeployed alone; the shop and the portal before the backend exists | `redeploy`, `shop-before-backend` |

**Cannot show (Booking):** real PayWay (QR, cards, whitelist, RSA refund), real Resend, Telegram, Turnstile and Google; the public callbacks (PayWay hook, both Telegram webhooks, Google redirect); the 15-minute hold expiry and the timed jobs (24-hour reminder, review request, waitlist, payouts) are covered by the backend's HTTP tests, not waited for here; S3 images; admin two-factor. Plus everything under *What it cannot show* above.

## Marketplace

Same layout (`staging-local/marketplace/`, hosts `shop`, `vendors`, `api`, `mail`, `payway` under `marketplace.localhost`), `scripts/staging-local.sh marketplace up|redeploy <backend|worker|storefront|vendor-portal>|e2e|extra <payout-check|worker-down>|shop-before-backend|down|reset|creds|status|logs <service>`. Runbook: `marketplace/DOKPLOY_STAGING.md`. Six services as in the runbook (the vendor portal is the client with its own host).

- **Seed** is the runbook's own (Step 3): admin user, `seed.js`, and `seed-initial-data.js` (it gives the `t-shirt` the shared admin browser tests need); then ABA PayWay is added to the Cambodia region through the admin API and the customer bot's webhook is set. `up` on kept volumes skips the seeds when the `t-shirt` exists.
- **Stand-ins** as Ecommerce: Resend (Mailpit), PayWay, Telegram, Turnstile, Google.
- **Deliberate differences:** `CLIENT_IP_HEADER=x-test-ip` on the backend, worker, shop and portal (the CI test stack has it too, `marketplace/docker-compose.test.yml`).
- **Two checks need something between two runs**: `extra payout-check` (6.F: makes two vendors' fulfilled, paid orders, moves their commissions into last month in SQL, runs the payout job once, then checks the payouts and "Mark paid" in the portal) and `extra worker-down` (6.H: stops the worker, pays by PayWay's webhook alone, starts the worker, checks the orders appear).
- **Cached lists:** the store's product lists live up to 60 seconds (F-262), so tests that approve, suspend or reactivate poll for up to 90 seconds.

| Scenario | Spec |
|---|---|
| IDOR and roles: vendor A cannot read, edit, restock, fulfil or delete vendor B's data; shopper, admin and stranger on vendor routes; strict product body | `flows.spec.ts` |
| Split order: a child order per vendor, commission, a vendor fulfils its part only, orders paging (`open`, `limit`, `offset`), stock and overselling | `flows.spec.ts` |
| Product life cycle: reject with note, fix, send again, delete a draft; suspended shop leaves the market and comes back; cancel cascades | `flows.spec.ts` |
| Wishlist and account pages (also `shopAccountJourneys`), vendor shop page, mixed cart, shops directory, unapproved shop, portal pages: layout and accessibility | `flows.spec.ts`, `shop.spec.ts` |
| Sign-up, reset, vendor confirm and reset mails in Mailpit, payout-account change mail, order mail, staff and customer Telegram, CAPTCHA | `staging-local.spec.ts` |
| Google sign-in, refusal on an existing password account, cancel | `staging-local.spec.ts` |
| PayWay approve, decline, webhook alone, refund holding the commission | `staging-local.spec.ts` |
| HTTPS: CORS for shop and portal, headers, cookies, lockouts, rate limits, `/admin` 401, a suspended vendor signed out, the runbook's Step 7 | `staging-local.spec.ts` |
| Admin pages: vendors, product moderation, vendor orders, payouts, order widget | `staging-local.spec.ts` |
| Payout day (6.F), worker down (6.H) | `two-phase.spec.ts` via `extra` |
| Each service redeployed alone; the shop before the backend exists | `redeploy`, `shop-before-backend` |

**Cannot show (Marketplace):** real PayWay (QR, cards, whitelist, RSA refund), real Resend, Telegram, Turnstile and Google; the public callbacks (PayWay hook, customer Telegram webhook, Google redirect); the monthly payout is run by hand with SQL-shifted dates, not waited for; S3 images (the portal has no image upload route, an owner decision); admin two-factor. Plus everything under *What it cannot show* above.

## Reseller

Same layout (`staging-local/reseller/`, hosts `shop`, `sellers`, `api`, `mail`, `payway` under `reseller.localhost`, plus the **seller shop hosts** `shop-a`, `shop-b`, `shop-c`, `shop-m`), `scripts/staging-local.sh reseller up|redeploy <backend|worker|storefront|seller-portal>|e2e|extra <payout-check|worker-down>|shop-before-backend|down|reset|creds|status|logs <service>`. Runbook: `reseller/DOKPLOY_STAGING.md`. Six services as in the runbook (the seller portal is its own service, its own image and env file, health check `/login`).

- **Seed** is the runbook's own (Step 3): admin user, `seed.js`, and `seed-initial-data.js` (it gives the `t-shirt` the sellers pick and the shared browser tests need); then ABA PayWay is added to the Cambodia region through the admin API and the customer bot's webhook is set. `up` on kept volumes skips the seeds when the `t-shirt` exists. Sellers are made by the tests (the admin invites, the seller registers and accepts), as in Step 6.
- **Domain mode on purpose.** The runbook's staging uses `SELLER_RESOLVE_MODE=path`; production uses `domain`, and the per-seller host is where the interesting problems are (CORS, PayWay return, cart cookie). So the local storefront runs in `domain` mode with four seller hosts that point at the one shop: all four are in the backend's `STORE_CORS`, `shop-a` and `shop-b` are in `PAYWAY_RETURN_HOSTS`, **`shop-c` and `shop-m` are not** (`shop-c` tests the refusal, `shop-m` the phone-sized checks). The CI test stack keeps path mode (`/api/seller/<handle>`), so `seller-shop.spec.ts` (path mode) skips on the local staging.
- **Stand-ins** as Ecommerce: Resend (Mailpit), PayWay, Telegram, Turnstile. Sign in with Google is not part of Reseller.
- **Deliberate differences:** `CLIENT_IP_HEADER=x-test-ip` on the backend, worker, shop and portal (the CI test stack has it too, `reseller/docker-compose.test.yml`).
- **Two checks need something between two runs**: `extra payout-check` (the commissions of two sellers' orders are moved into last month in SQL, the payout batch runs once, then the report, "pay" with a reference and the portal's Payouts table are checked) and `extra worker-down` (stops the worker, pays by PayWay's webhook alone on a seller host, starts the worker, checks the order and the commission appear).
- **Cached lists:** the store's product lists live up to an hour (the Caching Module default; Reseller keeps it, F-266), and a list that was empty when cached stays empty. Tests that pick products read the shop only after the picks.
- **Do not delete `staging-local/reseller/certs` under a running stack** (`reset` does it properly): the containers keep the old, deleted directory mounted, the PayWay stand-in then fails with "unable to verify the first certificate" and its callback never reaches the backend (browsers still return, so the symptom is an order that never appears). `compose up -d --force-recreate --no-deps payway-stub outside-stub traefik` after regenerating them.

| Scenario | Spec |
|---|---|
| Seller sale: order credited to the seller whose key made the cart, commission at the shop rate or the seller's own, no customer details, seller B sees nothing of seller A (orders, commissions, payouts) | `flows.spec.ts` |
| Picks: only picked products in a seller's shop, refused ids change nothing; payout fields need the seller's password, other settings do not; forbidden fields (domain, rate, status, handle) refused | `flows.spec.ts` |
| Tokens: seller routes refuse no token, a bad token and an admin token; a seller token opens no admin route; a pending or suspended seller has no shop and no portal | `flows.spec.ts` |
| Payout path: pending, approved by the admin, paid with a reference (the seller sees each step); a cancelled order cancels the commission; invites are single use, weak passwords and duplicate handles refused | `flows.spec.ts` |
| Portal pages with data: sales, commissions, settings error keeps what was typed; accessibility and layout on phone and desktop | `flows.spec.ts`, `seller-portal-pages.spec.ts` |
| Seller hosts: each host shows its seller (name, canonical, picks only), an unowned host and the shop's own host show the owner's shop, suspended and reactivated, a host moved to another seller, one cart per host, a shopper signs in on a seller host | `staging-local.spec.ts` |
| PayWay on seller hosts: approve returns to a listed host and credits the seller; an unlisted host returns to the shop host and the order and commission are still made (by the callback); decline returns to the host's checkout with no order and no mail | `staging-local.spec.ts` |
| Seller mail and Telegram: forgot-password mail (link on the portal, once, same answer for an unknown email), order mail and the staff alert | `staging-local.spec.ts` |
| HTTPS: CORS for every shop host and the portal, headers on every host, cookies, `/admin` 401 incl. the seller routes, lockout, sign-up flood, http to https, the runbook's Step 7 | `staging-local.spec.ts` |
| Admin dashboard: invite a seller, suspend (signs the portal out), reactivate, Seller payouts page | `staging-local.spec.ts` |
| Payout day, worker down | `two-phase.spec.ts` via `extra` |
| Each service redeployed alone; the shop and the portal before the backend exists | `redeploy`, `shop-before-backend` |

**Cannot show (Reseller):** real PayWay (QR, cards, ABA whitelisting of each seller host, RSA refund), real Resend, Telegram and Turnstile; the public callbacks (PayWay hook, customer Telegram webhook); real DNS and a certificate for each seller's own domain (here the hosts are `*.reseller.localhost` with one certificate); the event bus's retries after a database blip (F-217: timing, covered by the config test); the monthly payout is run by hand with SQL-shifted dates, not waited for. Plus everything under *What it cannot show*.

## The six categories

| Category | Findings | Local staging e2e (desktop + phone) | CI stack e2e | Services |
|---|---|---|---|---|
| Wholesale | F-249, F-250 | 66 passed, 4 skipped | by CI | backend, worker, storefront |
| Ecommerce | F-251 to F-254 | 96 passed | 50 passed, 46 skipped | backend, worker, storefront |
| POS | F-255 to F-259 | 120 passed | 94 passed, 26 skipped | backend, worker, storefront, till |
| Booking Services | F-260, F-261 | 106 passed, 2 skipped | 50 passed, 58 skipped | backend, worker, storefront, provider portal |
| Marketplace | F-262 to F-264 | 106 passed, 10 skipped | 50 passed, 46 skipped | backend, worker, storefront, vendor portal |
| Reseller | F-265, F-266 | 71 passed, 25 skipped (+ payout day, worker down) | 44 passed, 52 skipped | backend, worker, storefront, seller portal |

"Skipped" are tests that belong to the other stack (the local staging has HTTPS, Mailpit and stand-ins, the CI stack does not) or to one project. What none of them can show is the same for all six: the real Dokploy (Swarm, auto-deploy, Let's Encrypt, backups) and the real outside accounts (PayWay, Resend, Telegram, Turnstile, Google, S3).

## Adding a category

Copy `staging-local/wholesale/` (or `staging-local/pos/` for a category with a client app of its own) to `staging-local/<category>/`, adapt `compose.yml` (services, ports), `*.env.example`, `category.sh` (`SERVICES`, `HOSTS`, `cat_seed`, `cat_e2e_env`) and the traefik routes; `scripts/staging-local/check-env.sh <category>` reads that category's runbook.
