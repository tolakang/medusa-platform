# Runbook: `marketplace-staging` on Dokploy (TASKS P6-13)

> Dokploy menu names checked against the v0.32.0 source on 2026-12-25 (not yet clicked through on a server). Dated test results below were seen on the older dashboard.

A click-by-click setup of the Marketplace category on a Dokploy **staging** project, written like the POS and Booking runbooks (`../pos/DOKPLOY_STAGING.md`, `../booking-services/DOKPLOY_STAGING.md`). You don't need any other runbook. Do the steps **in order**. Each step ends with **Check** (what you should see) and **Reply with** (what to send so I can verify from here). Field names are Dokploy's own, verified on the Ecommerce, POS and Booking staging (findings F-011, F-012, F-016, F-017, F-019, F-020, F-021).

Vendors sign up in the vendor portal, the marketplace approves them and their products, and customers buy from several vendors in one checkout: the order is split into one child order per vendor, each with its commission (plan §9.6).

## Fast path

Already did another staging? The short version, each line a step below:
1. 3 hostnames (A records) and 7 secrets (Step 0); your shop's name.
2. Project `marketplace-staging`, `marketplace-postgres` (database `marketplace`), `marketplace-redis` (Step 1).
3. `marketplace-backend`: Docker File `marketplace/backend/Dockerfile`, Context Path `.`, Watch Paths `marketplace/backend/**`, `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`; env block; port 9000; health check (Step 2).
4. Admin user, `seed.js`, copy the `pk_…` (Step 3).
5. `marketplace-worker`: the backend's env with the three worker lines (Step 4).
6. `marketplace-storefront`: build args with the `pk_…`, runtime env, port 8000 (Step 5).
7. `marketplace-vendor-portal`, port 3000, then the portal lines on the backend and worker (Step 5b).
8. A vendor signs up, is approved, adds a product; a customer buys from two vendors, they ship, get paid, a refund is held, the worker is stopped once, a shop is suspended (Step 6); what I check (Step 7); independence and alerts (Step 8).

**Never paste secret values** in chat: keys, passwords, connection URLs, tokens.

When you're done you have one Dokploy project, `marketplace-staging`, with **6 services**:

| Service | What it is | Domain → container port | Step |
|---|---|---|---|
| `marketplace-postgres` | database `marketplace` | none | 1 |
| `marketplace-redis` | cache, events, locks | none | 1 |
| `marketplace-backend` | Medusa server + admin | `<api host>` → 9000 | 2–3 |
| `marketplace-worker` | Medusa worker (same image): emails, Telegram alerts, vendor payouts, clean-ups | none | 4 |
| `marketplace-storefront` | the marketplace shop | `<shop host>` → 8000 | 5 |
| `marketplace-vendor-portal` | where vendors sign up, add products and see orders | `<portal host>` → 3000 | 5b |

> **Shared core (plan §4–§5):** Marketplace is in the root pnpm workspace (SC-1): every app builds with Docker Context Path `.` (the repo root) and also watches the root `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`. Production deploys from `release/marketplace`, which only you move. Details: `README.md` → *Shared core and release branches*.

---

## Step 0: Decide and prepare (about 5 minutes)

### A. Hostnames
1. Pick 3 hostnames, for example:
   - `<api host>` = e.g. `marketplace-api.<your-domain>`: backend and admin
   - `<shop host>` = e.g. `marketplace.<your-domain>`: the shop
   - `<portal host>` = e.g. `vendors.<your-domain>`: the vendor portal
2. At your DNS provider, create an **A record** for each one, pointing to the Dokploy server's IP: the same IP as the other staging projects.
3. **No DNS?** Use Dokploy's **Generated** domains instead. They are HTTP only, so write `http://` instead of `https://` everywhere below.

### B. Secrets
On your own computer, run this **7 times**:
```bash
openssl rand -hex 32
```
Save each result in your password manager under these names:

| Name | Used as | On |
|---|---|---|
| A | `JWT_SECRET` | backend, worker |
| B | `COOKIE_SECRET` | backend, worker |
| C | `AUTH_MFA_ENCRYPTION_KEY` (admin 2FA; never change it later) | backend, worker |
| D | `REVALIDATE_SECRET` | backend, worker, storefront |
| E | `SHOPPER_IP_SECRET` | backend, worker, storefront, vendor portal |
| F | `ORDER_ACCESS_SECRET` | backend, worker, storefront |
| G | `COOKIE_SECRET` of the vendor portal (its own) | vendor portal |

### C. Optional extras (recommended: later)
- S3 images, Resend email, CAPTCHA, Telegram alerts and ABA PayWay and Google sign-in can all be added after the core passes.
- Without them, images stay on the container's disk (lost on redeploy), emails and Telegram messages only go to the worker's log, sign-in has no CAPTCHA (the per-IP limits and the lockout still apply), and customers pay with the built-in **manual payment**. Every check in Step 6 still works, except 6.H, which needs ABA PayWay.
- Use a **separate** bucket, Resend sender, Telegram group and Google client from the other shops. The PayWay sandbox values from Ecommerce work here too.

### D. Shop name
The name shown in the shop's header, footer and page titles. It goes into `NEXT_PUBLIC_SHOP_NAME` in Step 5.

**Reply with:** the hostnames (or "generated domains"), and "extras now" or "extras later".

---

## Step 1: Project and databases (about 5 minutes)

### A. Project
1. Dokploy → **Projects** → **Create Project**.
2. Name: `marketplace-staging` → **Create**.

### B. Postgres
1. Open `marketplace-staging` → **Create** → **Database** → **PostgreSQL**.
2. Name: `marketplace-postgres`. **Database Name:** `marketplace`. Keep the user and password Dokploy suggests.
3. **Create**, then **Deploy**.
4. **Connection** tab → **Internal connection** → copy the URL (it starts with `postgresql://`) into your password manager as **DB URL**.
5. Leave **Public access** **off** (external port empty). Setting a port opens port 5432 to the internet.

### C. Redis
1. **Create** → **Database** → **Redis**.
2. Name: `marketplace-redis` → **Create** → **Deploy**.
3. **Connection** tab → **Internal connection** → copy the URL (it starts with `redis://`) into your password manager as **REDIS URL**.

**Check:** both services show as running (green).

**Reply with:** "Step 1 done".

---

## Step 2: Backend server `marketplace-backend` (about 20 minutes, mostly build time)

### A. Create the app and connect the code
1. In `marketplace-staging`: **Create** → **Application** → name `marketplace-backend` → **Create**.
2. **Source** tab → **Provider: GitHub**: Repository `medusa-platform`, Branch `main`, **Build Path** `/`, Trigger Type **On Push** → **Save**.
3. **Build** tab → **Builder: Dockerfile**: Docker File `marketplace/backend/Dockerfile`, Docker Context Path `.` (the repo root) → **Save**.
4. **Watch Paths**, one per line: `marketplace/backend/**`, `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` → **Save**. Never leave this box empty: an empty box redeploys the app on every push (F-019).

### B. Environment variables
1. **Environment** tab → **Variables** box. Paste this, then replace every `<…>`:
   ```
   NODE_ENV=production
   PORT=9000
   DATABASE_URL=<DB URL from step 1.B>
   DATABASE_SSL=false
   REDIS_URL=<REDIS URL from step 1.C>
   MEDUSA_FF_CACHING=true
   JWT_SECRET=<A>
   COOKIE_SECRET=<B>
   SHOP_NAME=                        # optional; the store's name when seeded, empty = "Online Shop"
   AUTH_MFA_ENCRYPTION_KEY=<C>
   STORE_CORS=https://<shop host>
   ADMIN_CORS=https://<api host>
   AUTH_CORS=https://<api host>,https://<shop host>
   MEDUSA_BACKEND_URL=
   DISABLE_MEDUSA_ADMIN=false
   MEDUSA_WORKER_MODE=server
   RUN_MIGRATIONS=true
   STOREFRONT_URL=https://<shop host>
   REVALIDATE_SECRET=<D>
   SHOPPER_IP_SECRET=<E>
   ORDER_ACCESS_SECRET=<F>
   CLIENT_IP_HEADER=
   WISHLIST_SHARE_DAYS=
   ```
   The vendor lines (`VENDOR_CORS`, `VENDOR_PORTAL_URL`, `MARKETPLACE_*`) come in Step 5b, once the portal has its host.
2. **Check two lines before saving:** `DATABASE_URL` starts with `postgres`; `REDIS_URL` starts with `redis`. Swapping them was the main mistake on the Ecommerce staging (F-012).
3. Generated domains: use `http://` in every URL.
4. Leave **Build arguments** empty → **Save**.

**Optional extras** (only if you said "extras now"). Add these lines below the block; the meaning of each is in `marketplace/backend/.env.example`. An empty group turns that feature off or makes it only log. With PayWay, also do step 3.D.
```
# Product images (S3 / RustFS / SeaweedFS); a bucket of its own, e.g. marketplace-staging
S3_FILE_URL=https://<public storage host>/<bucket>
S3_ACCESS_KEY_ID=<key>
S3_SECRET_ACCESS_KEY=<secret>
S3_REGION=us-east-1
S3_BUCKET=<bucket>
S3_ENDPOINT=<storage API URL>
S3_FORCE_PATH_STYLE=true
S3_ACL=false
# Admin upload limits (P1-11, P1-12); empty = 0.8 MB default, 5 MB ceiling
UPLOAD_MAX_FILE_SIZE_MB=
UPLOAD_MAX_FILE_SIZE_CEILING_MB=
# Emails (P1-04, P1-18): order emails, and account emails (verify, password reset)
RESEND_API_KEY=<Resend key>
RESEND_FROM=My Shop <orders@<verified domain>>
RESEND_FROM_ACCOUNT=My Shop <verify@<verified domain>>   # empty = RESEND_FROM
# CAPTCHA (P1-21), server only; must match the storefront's NEXT_PUBLIC_CAPTCHA_PROVIDER.
# Provider setup: ecommerce/DOKPLOY_STAGING.md (CAPTCHA step).
CAPTCHA_PROVIDER=                 # recaptcha | turnstile | empty = off
CAPTCHA_SECRET_KEY=               # turnstile: secret key
RECAPTCHA_PROJECT_ID=             # recaptcha: Google Cloud project ID
RECAPTCHA_API_KEY=                # recaptcha: API key (reCAPTCHA Enterprise API)
RECAPTCHA_SITE_KEY=               # recaptcha: key ID (score-based)
# Sign in with Google (P1-20), backend AND worker; off unless all three are set.
# Setup: ecommerce/DOKPLOY_STAGING.md "Sign in with Google". Leave empty to keep it off,
# then leave the storefront's NEXT_PUBLIC_GOOGLE_SIGN_IN empty too.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=https://<shop host>/api/auth/google/callback
# Staff Telegram alerts: orders, refunds, attacks, failed jobs. Both on the backend AND the worker.
# Bot token and chat ID: "Telegram bot and chat ID, step by step" (Step 8).
TELEGRAM_BOT_TOKEN=<staff bot token>
TELEGRAM_CHAT_ID=<staff group id, negative>
# Customer Telegram updates (P1-17; refunds too, D16): a SEPARATE bot from the staff bot.
# After the first deploy, register its webhook once in the backend terminal:
#   cd /app && docker-entrypoint.sh medusa exec ./src/scripts/telegram-set-webhook.js https://<api host>/telegram/webhook
TELEGRAM_CUSTOMER_BOT_TOKEN=<customer bot token>
TELEGRAM_CUSTOMER_BOT_USERNAME=<customer bot username, without @>
TELEGRAM_CUSTOMER_WEBHOOK_SECRET=<openssl rand -hex 32>
# ABA PayWay (P1-03); empty API URL = sandbox; the same sandbox values as Ecommerce work
PAYWAY_MERCHANT_ID=<merchant id>
PAYWAY_API_KEY=<the "Public Key" from ABA's email>
PAYWAY_API_URL=
PAYWAY_RETURN_URL=https://<api host>/hooks/payment/payway_payway
# ABA's RSA public key for automatic refunds (one line, "\n" for new lines)
PAYWAY_RSA_PUBLIC_KEY=<the RSA public key from ABA>
# Worker: delete never-verified sign-ups after N days (default 28)
UNVERIFIED_ACCOUNT_RETENTION_DAYS=
```

### C. Domain and Swarm settings
1. **Networking** tab → **Add domain**: Host `<api host>`, Path `/`, **Container Port `9000`**, HTTPS on, Certificate **Let's Encrypt** → **Create**.
2. **Deploy** tab → **Swarm** → **Advanced service spec**:
   - **Health check**, **Test** in exactly **two boxes**: box 1 `CMD-SHELL`, box 2 `node -e "fetch('http://localhost:9000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`. Interval `30000000000`, Timeout `10000000000`, Start Period `120000000000`, Retries `3` → **Save**. One box, or `CMD` instead of `CMD-SHELL`, leaves the app stuck in "Starting" (F-021).
   - **Update config:** Parallelism `1`, Delay `10000000000`, Failure Action **Rollback**, Monitor `10000000000`, Max Failure Ratio `0`, Order **Start First** → **Save**. The two dropdowns show "Select…" again after saving: a display quirk, the values are stored (F-020).
   - **Replicas:** `1` (the sign-in limits are counted in memory, F-203).

   After the next deploy, confirm on the server that the update settings were stored:
   ```bash
   docker service inspect $(docker service ls --format '{{.Name}}' | grep marketplace-backend) --format '{{json .Spec.UpdateConfig}}'
   ```
   It must include `"FailureAction":"rollback"` and `"Order":"start-first"`. If not, pick both dropdowns again, **Save** (not **Clear**), and redeploy. The same check works for every app.

### D. Deploy and check
1. **Deploy**. The first build takes about 5–10 minutes.
2. **Logs** tab: near the end you see the migrations finish, then `Server is ready on port: 9000`.
3. Open `https://<api host>/health`.

**Check:** the page shows **OK**.

**Reply with:** `<api host>`, what `/health` showed, and if the deploy failed, the ~20 log lines around the first error (logs never print the secrets).

---

## Step 3: Admin user, staging data and publishable key (about 10 minutes)

### A. First admin user
1. `marketplace-backend` → **Terminal** (icon at the top of the service panel). It opens a shell in the running container.
2. Run this, with your own email and a strong password:
   ```bash
   docker-entrypoint.sh medusa user -e <your-email> -p '<a strong password>'
   ```
3. **Check:** it prints that the user was created.

This email becomes the admin login. Use a different one for a shop account later (Step 6): an admin login blocks a shop account with the same email.

### B. Staging data
In the same terminal (the seeds come from `packages/medusa-core/src/scripts`):
1. **Cambodia shop (always):**
   ```bash
   docker-entrypoint.sh medusa exec ./src/scripts/seed.js
   ```
   It sets the store currencies to **USD** (default) + **KHR**, and adds the Cambodia region, the Phnom Penh stock location and "Phnom Penh Delivery" (placeholder $1.50), on Medusa's first-boot **Default Sales Channel**. It adds no products and is safe to re-run.
2. **Optional demo data:** a Europe region, a European Warehouse and 4 products; then 50 more for paging and filters:
   ```bash
   docker-entrypoint.sh medusa exec ./src/scripts/seed-initial-data.js
   docker-entrypoint.sh medusa exec ./src/scripts/seed-demo-products.js
   ```
3. **Currency check:** Admin → **Settings → Store**: USD is the default and KHR is listed.

### C. Publishable key (for the shop)
1. Open `https://<api host>/app` and log in with the admin from 3.A.
2. **Settings** → **Publishable API Keys**. There is one key.
3. Open it. Under **Sales Channels** it must list exactly **one** channel, **Default Sales Channel**. A key with two channels makes the shop's stock counts fail with a 400 (F-017).
4. Copy its token (`pk_…`). This one is not secret: it is built into the shop's public code.

### D. PayWay in the Cambodia region (only with PayWay)
Admin → **Settings** → **Regions** → **Cambodia** → **Payment providers**: add **payway** (`pp_payway_payway`) → **Save**. Without this the checkout shows no ABA PayWay option.

**Check:** you can log in to the admin; the sidebar shows **Vendors**, **Product moderation**, **Vendor orders** and **Vendor payouts**.

**Reply with:** "Step 3 done" and the `pk_…` token. With it I check from here that the key sees the products.

---

## Step 4: Worker `marketplace-worker` (about 10 minutes)

### A. Create the app
1. In `marketplace-staging`: **Create** → **Application** → name `marketplace-worker` → **Create**.
2. **Source** tab → **Provider: GitHub**: Repository `medusa-platform`, Branch `main`, **Build Path** `/`, Trigger Type **On Push** → **Save**.
3. **Build** tab → **Builder: Dockerfile**: Docker File `marketplace/backend/Dockerfile`, Docker Context Path `.` (the repo root) → **Save**.
4. **Watch Paths**, one per line: `marketplace/backend/**`, `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` → **Save**. Never leave this box empty: an empty box redeploys the app on every push (F-019).

### B. Environment
1. Copy **all** of `marketplace-backend`'s Environment Variables, including any optional extras. The worker sends the emails and Telegram messages, makes the monthly vendor payouts (`MARKETPLACE_PAYOUT_DAY`) and deletes never-verified sign-ups.
2. Change exactly these three lines:
   ```
   MEDUSA_WORKER_MODE=worker
   DISABLE_MEDUSA_ADMIN=true
   RUN_MIGRATIONS=false
   ```
3. **Save**.

### C. Swarm settings
1. **No domain**, and **no health check**: the worker isn't reachable from outside.
2. **Update config:** same as the backend, but Order **Stop First**, so there are never two workers at once → **Save**. **Replicas** `1`.

### D. Deploy and check
1. **Deploy**, only after `marketplace-backend` is healthy (the worker relies on its migrations).
2. **Logs** must show, with no errors: `[entrypoint] Starting Medusa (worker mode: worker)`, Redis connected, then `Server is ready on port: 9000`.

**Reply with:** "Step 4 done", or the log lines around the first error.

---

## Step 5: Shop `marketplace-storefront` (about 15 minutes)

### A. Create the app
1. In `marketplace-staging`: **Create** → **Application** → name `marketplace-storefront` → **Create**.
2. **Source** tab → **Provider: GitHub**: Repository `medusa-platform`, Branch `main`, **Build Path** `/`, Trigger Type **On Push** → **Save**.
3. **Build** tab → **Builder: Dockerfile**: Docker File `marketplace/storefront/Dockerfile`, Docker Context Path `.` (the repo root) → **Save**.
4. **Watch Paths**, one per line: `marketplace/storefront/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` → **Save**. Never leave this box empty: an empty box redeploys the app on every push (F-019).

### B. Build arguments
These are built into the shop's code. Changing one later means **Redeploy**.
```
NEXT_PUBLIC_MEDUSA_BACKEND_URL=https://<api host>
NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=<pk_… from step 3.C>
NEXT_PUBLIC_BASE_URL=https://<shop host>
NEXT_PUBLIC_DEFAULT_REGION=kh
NEXT_PUBLIC_SHOP_NAME=<your shop's name>
NEXT_PUBLIC_MANUAL_PAYMENT_LABEL= # empty = "Pay later (cash or bank transfer)"
NEXT_PUBLIC_CONTACT_URL=          # e.g. https://t.me/<shop>, or empty
NEXT_PUBLIC_VENDOR_PORTAL_URL=    # https://<portal host> (step 5b), shows "Sell on <shop>" in the footer; empty = no link
NEXT_PUBLIC_STRIPE_KEY=
NEXT_PUBLIC_CAPTCHA_PROVIDER=     # P1-21: same as the backend's CAPTCHA_PROVIDER, or empty
NEXT_PUBLIC_CAPTCHA_SITE_KEY=     # recaptcha: key ID; turnstile: site key
NEXT_PUBLIC_GOOGLE_SIGN_IN=       # P1-20: true only when the backend has the GOOGLE_* variables
S3_IMAGE_HOSTNAME=                # host part of the backend's S3_FILE_URL, or empty
S3_IMAGE_PATHNAME=/**
```
`kh` is the Cambodia region from `seed.js`. `NEXT_PUBLIC_STRIPE_KEY` stays empty: payments go through ABA PayWay (F-022).
A typo in any of these shows up later only as a 500 on every page (F-016), so check them twice.

### C. Variables (runtime)
```
NODE_ENV=production
PORT=8000
MEDUSA_BACKEND_URL=https://<api host>
REVALIDATE_SECRET=<D>
SHOPPER_IP_SECRET=<E>
ORDER_ACCESS_SECRET=<F>
CLIENT_IP_HEADER=                 # only behind another proxy (Cloudflare: cf-connecting-ip)
STOREFRONT_LOCALES=               # "true" shows the English / Khmer language picker (F-111)
```
→ **Save**.
- `SHOPPER_IP_SECRET` (same as the backend): the storefront forwards each shopper's IP, so one bot can't lock every shopper out of sign-in (P1-21).
- `ORDER_ACCESS_SECRET` (same as the backend): lets a guest open their own order page right after checkout; empty = only the signed-in owner can.
- `REVALIDATE_SECRET` (same as backend and worker): admin changes to products show in the shop within seconds. Check: `curl -s -X POST https://<shop host>/api/revalidate` answers `401`.

### D. Domain and Swarm settings
1. **Networking** tab → **Add domain**: `<shop host>`, Path `/`, **Container Port `8000`**, HTTPS on, Let's Encrypt.
2. **Deploy** tab → **Swarm** → **Advanced service spec**:
   - **Health check**, **Test** in exactly **two boxes**: box 1 `CMD-SHELL`, box 2 `node -e "fetch('http://localhost:8000/favicon.ico').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`. Interval `30000000000`, Timeout `10000000000`, Start Period `60000000000`, Retries `3` → **Save**. One box, or `CMD` instead of `CMD-SHELL`, leaves the app stuck in "Starting" (F-021).
   - **Update config:** Parallelism `1`, Delay `10000000000`, Failure Action **Rollback**, Monitor `10000000000`, Max Failure Ratio `0`, Order **Start First** → **Save**. The two dropdowns show "Select…" again after saving: a display quirk, the values are stored (F-020).
   - **Replicas:** `1` (the sign-in limits are counted in memory, F-203).

### E. Deploy and check
1. **Deploy** (about 5 minutes).
2. Open `https://<shop host>/`.

**Check:** it redirects to `/kh` with your shop name and the products (none yet without demo data). The footer shows your shop name; no "Medusa", GitHub or "Powered by". On the server, `docker ps --filter name=marketplace- --format '{{.Names}} {{.Status}}'` shows backend and storefront `(healthy)`, worker `Up`.

**Reply with:** `<shop host>`, and "Step 5 done" or what you see instead.

---

## Step 5b: Vendor portal `marketplace-vendor-portal` (about 15 minutes)
Vendors open their shop here, confirm their email, and once approved add products and see their orders and payouts.

### A. Create the app
1. In `marketplace-staging`: **Create** → **Application** → name `marketplace-vendor-portal` → **Create**.
2. **Source** tab → **Provider: GitHub**: Repository `medusa-platform`, Branch `main`, **Build Path** `/`, Trigger Type **On Push** → **Save**.
3. **Build** tab → **Builder: Dockerfile**: Docker File `marketplace/vendor-portal/Dockerfile`, Docker Context Path `.` (the repo root) → **Save**.
4. **Watch Paths**, one per line: `marketplace/vendor-portal/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` → **Save**. Never leave this box empty: an empty box redeploys the app on every push (F-019).

### B. Variables (runtime; no build arguments needed)
```
NODE_ENV=production
PORT=3000
MEDUSA_BACKEND_URL=https://<api host>
COOKIE_SECRET=<G>
SHOPPER_IP_SECRET=<E>
CLIENT_IP_HEADER=
NEXT_PUBLIC_BASE_URL=https://<portal host>
```
→ **Save**. `NEXT_PUBLIC_BASE_URL` is the portal's own public address: it is a runtime variable (not a build argument) and the portal builds its sign-out and sign-in redirects from it. `COOKIE_SECRET` is this portal's own, not the backend's: it seals the vendor portal's session cookie. `SHOPPER_IP_SECRET` is the backend's, so the sign-in limits count each vendor's own IP.

### C. Domain and Swarm settings
1. **Networking** tab → **Add domain**: `<portal host>`, Path `/`, **Container Port `3000`**, HTTPS on, Let's Encrypt.
2. **Deploy** tab → **Swarm** → **Advanced service spec**:
   - **Health check**, **Test** in exactly **two boxes**: box 1 `CMD-SHELL`, box 2 `node -e "fetch('http://localhost:3000/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`. Interval `30000000000`, Timeout `10000000000`, Start Period `60000000000`, Retries `3` → **Save**. One box, or `CMD` instead of `CMD-SHELL`, leaves the app stuck in "Starting" (F-021).
   - **Update config:** Parallelism `1`, Delay `10000000000`, Failure Action **Rollback**, Monitor `10000000000`, Max Failure Ratio `0`, Order **Start First** → **Save**. The two dropdowns show "Select…" again after saving: a display quirk, the values are stored (F-020).
   - **Replicas:** `1` (the sign-in limits are counted in memory, F-203).

### D. Tell the backend about it
In **marketplace-backend** and **marketplace-worker** → **Environment** (the worker sends the emails, so it needs them too):
```
VENDOR_CORS=https://<portal host>
VENDOR_PORTAL_URL=https://<portal host>
MARKETPLACE_DEFAULT_COMMISSION_RATE=10
MARKETPLACE_REQUIRE_PRODUCT_APPROVAL=true
MARKETPLACE_PAYOUT_DAY=1
```
and add `,https://<portal host>` to the end of `AUTH_CORS`. **Save**, then **Deploy** the backend, then the worker.

### E. Deploy and check
1. **Deploy** `marketplace-vendor-portal` (about 5 minutes).
2. Open `https://<portal host>/login`.

**Check:** the sign-in page shows. The full vendor flow is in Step 6.

**Reply with:** `<portal host>`, and "Step 5b done" or what you see instead.

---

## Step 6: A vendor, their product, a split order (about 30 minutes)

### A. A vendor signs up
1. Open `https://<portal host>/login` → **New vendor? Open a shop** → an email you can read (not the admin email), a new password and a shop name, e.g. "Vendor One" (handle `vendor-one`) → **Create shop**.
2. Confirm the email: **with Resend**, open the link in the email; **without Resend**, `marketplace-worker` → **Logs** → search `auth-verify-email` → copy the `url` value and open it. The link opens the portal's `/verify-account`.
3. Sign in: the portal shows a notice that the shop waits for approval, and no data.

### B. The marketplace approves the vendor
1. Admin → **Vendors** → Vendor One → **Approve** (active). Its own stock location is created (F-080).
2. Back in the portal, reload: the pages show **Products**, **Orders**, **Payouts** and **Settings**.

### C. The vendor adds a product
1. Portal → **Products** → add a product with a USD price and a stock quantity, e.g. 10.
2. Admin → **Product moderation**: it is waiting (`MARKETPLACE_REQUIRE_PRODUCT_APPROVAL=true`) → **Approve**.
3. Repeat A–C for a second vendor ("Vendor Two") with one product. Use another email (with Gmail, `you+v2@gmail.com` reaches the same inbox).

**Check:** both products show in the shop, each with "Sold by" and the vendor's name; `https://<shop host>/kh/vendors/vendor-one` lists Vendor One's product.

### D. A customer buys from both
1. Shop → **Account** → join with a third email → confirm it (as A.2) → sign in.
2. Add one product of each vendor to the cart → **Checkout** → a Phnom Penh address → delivery → pay (**ABA PayWay** sandbox **Mastercard 5156 8399 3770 6777**, exp **01/30**, CVV **993**, or the manual payment).
3. Note the **order number**.

**Check:**
- Admin → **Orders**: the parent order; **Vendor orders**: one child order per vendor, each with its commission (10% of its items, without tax and shipping).
- Each vendor's portal → **Orders** shows only its own child order.
- Admin → **Vendor payouts**: both vendors with what is owed, paid on `MARKETPLACE_PAYOUT_DAY`.

**Reply with:** the order number, and "vendors, approval, split order OK" or what went wrong at which step.

### E. Each vendor ships its part
1. Vendor One's portal → **Orders** → the order → **Mark fulfilled** → "Yes, mark fulfilled" with a tracking number (e.g. `TEST123`) and a link `https://example.com/track/TEST123`. Do the same for Vendor Two without a tracking number.
2. Shop → **Account** → **Orders** → the order.

**Check:**
- Vendor One's order says "Fulfilled" and shows `Tracking: TEST123`; Vendor Two's says "Fulfilled".
- The customer's order page lists **Delivery**: "From Vendor One" with the tracking number as a link (opens `example.com`), and "From Vendor Two" with no tracking. Each vendor's own part only. (Expected from the code, not yet run: the line reads "Being packed", because the portal creates the fulfilment but no shipment, so "Shipped" and "Delivered" never show. Note what you see.)
- Only the customer's account shows this: a guest sees the items but no parcels.

### F. Payouts (the job only pays what was recorded **before the 1st of this month**)
The payout job pays last month's commissions of *fulfilled* orders whose customer payment is *captured*. A test order made this month is due only next month, so make it due now:
1. Payment captured: with ABA PayWay it is; with the manual payment, Admin → the parent order → **Payment** → capture.
2. In the Dokploy **marketplace-postgres** terminal (`psql`), move this test's commissions into last month (replace the order ids with the two **Vendor orders** ids from Step D):
   ```sql
   update vendor_commission set created_at = created_at - interval '1 month' where order_id in ('<child order id 1>', '<child order id 2>');
   ```
3. Set `MARKETPLACE_PAYOUT_DAY` on **marketplace-worker** to **tomorrow's date in UTC** (1–28), **Deploy** it, and wait for 02:00 UTC that day (09:00 in Cambodia). The job runs once a day.
4. Admin → **Vendor payouts**.

**Check:** one payout per vendor and currency for last month's `YYYY-MM`, amount = the child order's total − its commission (Step D). Enter a reference (e.g. `TEST-BANK-1`) → **Mark paid**. In the vendor's portal → **Payouts**: "Paid <date>" with the reference, and "Earned, not in a payout yet" no longer counts that order. Set `MARKETPLACE_PAYOUT_DAY` back to `1`.

### G. A refund is held for review
1. Make a third order from Vendor One (Step D) and fulfil it (Step E). Admin → the parent order → refund part of the payment (with the manual payment, capture it first).
2. Vendor One's portal → **Payouts**: the **On hold** box shows that order's amount with the reason, and "Earned" no longer includes it.
3. Admin → **Vendor payouts** → **Refunds to review** → the order → **Keep**, or enter a lower amount and **Reduce**, or **Pay nothing**.

**Check:** the held amount appears in the next payout (Keep or Reduce) or never (Pay nothing). The on-hold box disappears from the portal.

### H. The worker is down while an order is paid (PayWay webhook path)
The vendor orders of a cart that Medusa itself completes (the PayWay webhook, when the customer closes the tab) are made by a background event. This checks that the order is not lost while the worker is down.
1. Dokploy → **marketplace-worker** → **Stop**.
2. Make an order with one product of each vendor and pay with **ABA PayWay** (sandbox card in Step D), then **close the tab on PayWay's page** before it returns to the shop.
3. Admin → **Orders**: the parent order exists (paid). **Vendor orders**: none for it yet. The vendors' portals show nothing.
4. **Start** `marketplace-worker` and wait 1–2 minutes.

**Check:** one child order per vendor now exists for that parent, each vendor sees only its own, and the commissions are recorded. If they never appear, the order's event was lost: send the worker's log lines containing `order.placed` and `Retrying`. The check also proves the worker's Redis connection (`REDIS_URL` on the worker is the same as on the backend).

### I. A suspended shop leaves the market
1. Admin → **Vendors** → Vendor Two → **Suspend**.
2. Shop: Vendor Two's product no longer shows, `https://<shop host>/kh/vendors/vendor-two` is a 404 (it can take up to a minute: the shop's list cache, F-262), and a cart that still holds it refuses checkout. The vendor's portal sends them back to the sign-in page (their token is refused, F-264). **Reactivate** it afterwards.

**Reply with:** one line each for D to I, e.g. "E: tracking shown, F: payouts match, G: refund held, H: vendor orders appeared after the worker started, I: shop hidden", or what went wrong at which step.

---

## Step 7: What I check from here
With your hosts, the `pk_…` key and the order numbers, I check:

| Check | Pass |
|---|---|
| `https://<api host>/health` | 200 `OK` |
| `https://<api host>/app/` | 200 |
| `/store/products` with your key | both vendors' approved products, nothing still waiting for approval |
| `/store/vendors/vendor-one` | the vendor's shop page data |
| `https://<shop host>/kh` and a product page | render, with "Sold by" |
| `https://<portal host>/login` | 200; `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, no `x-powered-by` (the portal sends no `Content-Security-Policy`) |
| CORS | the API accepts the shop's origin and the portal's, refuses a foreign one |
| `https://<shop host>/` headers | `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, no `x-powered-by` (P1-30) |
| `/admin/customers/x/account` without sign-in | 401 (the customer tools are live, P1-26) |
| Lockout and attack alert | after 10 wrong admin passwords the 11th answers 429; you see "🔒 Account locked" in the staff group |

---

## Step 8: Independence, alerts and your admin checks

### A. Each app redeployed alone (about 15 minutes)
For each app below: open it → **Deploy** → wait until done → open the **Deployments** tab of the **other** apps: none may show a new entry. Check that the shop and `https://<api host>/health` still answer.

Order: `marketplace-storefront`, `marketplace-vendor-portal`, `marketplace-worker`, `marketplace-backend`.

**Reply with** one line per app, e.g. "storefront alone: others unchanged, all OK".

The automatic **rollback** was proven once for the whole repo in P0-19. These apps use the same Swarm settings, so it isn't repeated here.

### B. Customer tools in the admin (P1-23 to P1-26)
1. **Customers** → your test customer: the **Sign-in** card shows "Email and password" (or Google, if set up), and the **Access** card shows **Block**.
2. **Block** the test customer → sign in as them in the shop: refused. **Unblock**.
3. **Delete guard:** the customer from Step 6 has an order: **Delete** must refuse with "…Block them instead." A customer without orders can be deleted.
4. **Lockout:** 10 wrong passwords for one email in the shop → the 11th answers "Too many…" for 15 minutes, and the staff group gets "🔒 Account locked" (with Telegram set on the backend).

### C. Alerts (pre-deploy audit E-A3)
Dokploy's notifications (**Settings → Notifications**: Build failed, App deployed, Database backup, Dokploy restarted) cover every project on the server. They are on since 2026-11-14 (Ecommerce runbook §9.5), so there's nothing to add. The first deploy of this project posts to the group: that's the check. "App down" needs an outside uptime check on `https://<api host>/health` and the shop (Ecommerce runbook §9.5 point 4).

#### Telegram bot and chat ID, step by step
You need a **bot token** and the **chat ID** of the staff group. Skip this if you reuse an existing staff bot; a separate group per shop is better.
1. In Telegram, **@BotFather** → `/newbot` → a name → a username ending in `bot`. The token it answers (`123456789:AAH…`) is `TELEGRAM_BOT_TOKEN`. Never paste it in chat or a screenshot; if it leaks, `/revoke` it in BotFather and update the backend, the worker and Dokploy.
2. **New Group** → add yourself, the staff and the bot.
3. In the group, send `/start@<bot username>`. Then open `https://api.telegram.org/bot<token>/getUpdates` in a browser: the `"chat":{"id":-…` next to your group's `"title"`, **minus sign included**, is `TELEGRAM_CHAT_ID`. `"result":[]`: send the command again and reload. `"migrate_to_chat_id"`: use that new number. Close the tab after (the address contains the token).
4. Set both on the backend **and** the worker, then redeploy both. A missing `TELEGRAM_CHAT_ID` on the backend logs "No Telegram chat" and sends no attack alert (Ecommerce staging, 2026-12-04).

After this the results go into `docs/TASKS.md` → P6-13.

---

## Step 9: If something fails
1. Send the deployment's **log lines around the error**: the app → **Deployments** → the failed one → **View**.
2. Don't retry with changed settings first (`docs/DEV_FLOW.md` §6). We find the cause together.

| Symptom | Likely cause | Fix |
|---|---|---|
| Bad Gateway on the API; `Knex: Timeout acquiring a connection` | `DATABASE_URL` and `REDIS_URL` swapped or wrong (F-012) | fix step 2.B, redeploy |
| Every shop page 500 | typo in a storefront **build-time** argument (F-016) | fix step 5.B, **Redeploy** |
| App stuck in "Starting" / never healthy | health check in one box, or `CMD` instead of `CMD-SHELL` (F-021) | redo the two boxes |
| An app redeploys on every push | its Watch Paths box is empty (F-019) | the app's step A.4 |
| A push doesn't redeploy anything | the push touched no watched path, or the GitHub App delivery failed | the app's **Deployments** tab; GitHub → Settings → Applications → the Dokploy app → **Advanced → Recent Deliveries** |
| Shop shows no products | wrong publishable key, or the key has two sales channels (F-017) | step 3.C, then 5.B and Rebuild |
| Checkout shows no ABA PayWay | PayWay not added to the Cambodia region | step 3.D |
| No email arrives | no Resend: the link is in the **worker's** log (search the template name, e.g. `auth-verify-email`) | add Resend, or copy the `url` from the log |
| No attack alert in Telegram | `TELEGRAM_CHAT_ID` missing on the backend (only the worker had it) | step 2.B, both apps |
| Vendor confirm link opens the shop, not the portal | `VENDOR_PORTAL_URL` not set on the worker | step 5b.D, both apps |
| Portal sign-in "Failed to fetch" / CORS error | portal origin missing from `VENDOR_CORS` or `AUTH_CORS` | step 5b.D |
| Vendor product never shows in the shop | not approved in **Product moderation**, or the vendor isn't active | step 6.B–C |
| A just-approved or just-reactivated product still shows "not found" | the shop's cached product list answered "none" and is kept up to 60 seconds (F-262; before it was an hour, and an empty list was never cleared by events) | wait a minute and reload; a suspend or reactivate also clears the cache |
| A vendor with a wrong password sees the form empty | fixed (F-263): the portal's forms now keep what was typed after a refused save | redeploy the portal |
| A suspended vendor's portal sends them to the sign-in page, not a "paused" page | by design: a suspended vendor's token gets 401 from `/vendors/*` (the team is signed out), so the portal returns to sign-in | none |

---

## Backups and restore (TASKS P1-09)

Backups hold customer names, phones, addresses and orders: treat the bucket and its key like a password. The full background (why each setting, the RustFS and Dokploy issues found on the Ecommerce staging) is in `../ecommerce/DOKPLOY_STAGING.md` §7; the steps below are complete for this project.

### A. Storage: a private bucket and its own key
1. **Bucket:** in your S3 storage (RustFS), a bucket for this shop's backups only, e.g. `marketplace-backups`. **Private**: no public-read policy. Never the shop's image bucket.
2. **Key** that reaches only that bucket: `s3:ListBucket` on `arn:aws:s3:::<bucket>`; `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:AbortMultipartUpload` on `arn:aws:s3:::<bucket>/*`.
3. Dokploy → **Settings → S3 Destinations → Add destination** (e.g. `marketplace-backups-s3`): Provider **Any other S3 compatible provider**, the key, **Bucket** `<bucket>`, **Region** `us-east-1`, **Endpoint** the storage's S3 API address, **Additional Flags** `--streaming-upload-cutoff=200M` (needed for RustFS before 1.0.0). **Test** must succeed; it only lists the bucket, so do the manual run in B.

### B. The backup
1. **marketplace-postgres** → **Backups** → **Add backup**: the destination from A; **Database** `marketplace` (the Database Name, not the service name); Schedule `0 19 * * *` (02:00 Cambodia); Prefix Destination `marketplace-staging` (no leading `/`); Keep the latest `14`; Enabled on.
2. Files land in `<bucket>/<postgres service name>/<prefix>/<UTC time>.sql.gz`: a gzipped `pg_dump -Fc`, restored with `pg_restore`.
3. **Manual run** (▶ on the backup row), then on the server:
   ```bash
   f=$(ls -t /etc/dokploy/logs/backup-*/*.log | head -1); grep -v -i "secret\|access-key" "$f" | tail -8
   ```
   **Check:** it ends with `✅ Backup uploaded to S3 successfully`, and the file is in the bucket. Never paste an unfiltered backup log: Dokploy before v0.29.9 prints the S3 keys in its own log.

### C. Restore test (before real orders)
Restores into a **throwaway** database; the live one is not touched.
1. **Create → Database → PostgreSQL**: name `marketplace-restore-test`, Database Name `marketplace`, the same Postgres image as `marketplace-postgres` → **Create** → **Deploy**. `docker service ls | grep -i restore` must show `1/1`.
2. Open **`marketplace-restore-test`** (check the name at the top: never the live service) → **Backups → Restore Backup**: the destination, the newest file (type `<postgres service name>/` in the search box), Database Name `marketplace` → **Restore**. **Check:** `Restore completed successfully!`.
3. On the server:
   ```bash
   c=$(docker ps --format '{{.Names}}' | grep restoretest | head -1); docker exec "$c" sh -c 'psql -U "$POSTGRES_USER" -d marketplace -c "select count(*) as orders, max(display_id) as last_order from \"order\";"'
   ```
   **Check:** `last_order` equals the newest order in the admin at the backup time.
4. **Delete** `marketplace-restore-test` (it holds customer data).

**Reply with:** "backup and restore OK" and the `last_order` number.

### D. Real disaster recovery
Only when the live data is lost or broken: **marketplace-postgres → Backups → Restore Backup** replaces the live database with the chosen file.
1. **Stop** `marketplace-backend` and `marketplace-worker`. 2. Note what is lost (everything after the backup time). 3. Restore. 4. **Deploy** the backend, then the worker. 5. Check `/health` and the latest order in the admin.

Practice it on staging first, never first on production.

---

## Production

Production is a **separate Dokploy project `marketplace`**, built with the steps of this runbook using production values, from Branch **`release/marketplace`** (only you move it; `README.md` → *Shared core and release branches*). This section adds only what staging doesn't need; the Ecommerce runbook §11 is the worked example.

### 1. Before you start
- [ ] Dokploy v0.29.9 or newer (**Settings → Web Server → Update**), then rotate the backup key once.
- [ ] Server hardened (plan §8.1): SSH-key login only, no root password login, no public Postgres port, OS updates applied.
- [ ] The commit to release is green in CI and passed this runbook's checks on staging.
- [ ] Release order (plan §8.2, D15): Ecommerce, then POS, then the other four, each after 24 hours of a clean run of the one before.

### 2. Values to collect (fresh; never copy a staging value)
- [ ] **Domains** for the backend, `marketplace-storefront`, `marketplace-vendor-portal`, with DNS at the Dokploy server.
- [ ] **Secrets**, each `openssl rand -hex 32`: `JWT_SECRET`, `COOKIE_SECRET`, `AUTH_MFA_ENCRYPTION_KEY`, `REVALIDATE_SECRET`, `SHOPPER_IP_SECRET`, `ORDER_ACCESS_SECRET`, the vendor portal's own `COOKIE_SECRET`. Shared values (`SHOPPER_IP_SECRET`, `REVALIDATE_SECRET`, `ORDER_ACCESS_SECRET`) match on every app that uses them.
- [ ] **Live ABA PayWay** (if used): `PAYWAY_MERCHANT_ID`, `PAYWAY_API_KEY`, the live `PAYWAY_RSA_PUBLIC_KEY`, `PAYWAY_API_URL=https://checkout.payway.com.kh`, `PAYWAY_RETURN_URL` on the production API host; ABA has whitelisted the production hosts and the server IP.
- [ ] **Storage:** a production image bucket and key, and a separate private backup bucket and key (Backups A).
- [ ] **Services:** Resend, Telegram (staff and customer bots), CAPTCHA keys for the shop host, a production Google client if Google sign-in is on. Each with its own production key or bot.

### 3. Deploy
1. Build the project with this runbook's steps, **Replicas = 1** on the backend and worker (plan R-h; the sign-in limits are in memory, F-203), Branch `release/marketplace` on every app.
2. Set up the backup (Backups A–B, Prefix `marketplace`) and do the restore test (C) **before** taking real orders.
3. Check: `scripts/test/deploy-check.sh https://<api host> https://<shop host> <pk_…>` passes; at checkout press **Cancel** on the PayWay page (pay for real only on purpose, then refund it).
4. Record the date, commit and ✅ in `docs/TASKS.md`.

### 4. Every later release (plan §8.2)
1. Staging first, with its checks. 2. **Back up production** (▶ on the backup row). 3. Move `release/marketplace` (from your own terminal):
   ```bash
   git fetch origin && git push origin origin/main:refs/heads/release/marketplace
   ```
4. Check `/health` and the shop.

**Rollback:** move `release/marketplace` back to the previous release (`README.md` → *Rollback*), plus `medusa db:rollback` of the migrated modules or a restore of the backup taken in step 2.

---

## Trying this on your Mac first

`docs/STAGING_LOCAL.md` (Marketplace) builds the same six services locally on Kiri, runs the browser tests against them (`scripts/staging-local.sh marketplace up`, then `... e2e`), and checks the payout day (6.F) and the worker-down step (6.H) with `... extra payout-check` and `... extra worker-down`. It cannot show real PayWay, Resend, Telegram, Turnstile or Google, nor the public callbacks.
