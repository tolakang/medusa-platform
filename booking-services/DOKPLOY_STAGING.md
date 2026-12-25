# Runbook: `booking-staging` on Dokploy (TASKS P3-18)

> Dokploy menu names checked against the v0.32.0 source on 2026-12-25 (not yet clicked through on a server). Dated test results below were seen on the older dashboard.

A click-by-click setup of the Booking services category on a Dokploy **staging** project, written like the POS runbook (`../pos/DOKPLOY_STAGING.md`), which passed on 2026-11-14. You don't need any other runbook. Do the steps **in order**. Each step ends with **Check** (what you should see) and **Reply with** (what to send so I can verify from here). Field names are Dokploy's own, verified on the Ecommerce and POS staging (findings F-011, F-012, F-016, F-017, F-019, F-020, F-021, F-086).

## Fast path

Already did the Ecommerce or POS staging? The short version, each line a step below:
1. Two hostnames (A records) and six secrets A–F (Step 0); your shop's name.
2. Project `booking-staging`, `booking-postgres` (database `booking_services`), `booking-redis` (Step 1).
3. `booking-backend`: Docker File `booking-services/backend/Dockerfile`, Context Path `.`, Watch Paths `booking-services/backend/**`, `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`; env block; port 9000; health check (Step 2).
4. Admin user, `seed.js`, `seed-booking-demo.js`, store currency USD, copy the `pk_…` (Step 3).
5. `booking-worker`: the backend's env with the three worker lines (Step 4).
6. `booking-storefront`: build args with the `pk_…`, runtime env, port 8000 (Step 5).
7. Optional `booking-provider-portal`, port 3000 (Step 5b).
8. Book, pay, cancel (Step 6); the kinds (Step 6b); independence (Step 8).

**Never paste secret values** in chat: keys, passwords, connection URLs, tokens.

When you're done you have one Dokploy project, `booking-staging`, with **5 services**:

| Service | What it is | Domain → container port | Step |
|---|---|---|---|
| `booking-postgres` | database `booking_services` | none | 1 |
| `booking-redis` | cache, events, locks | none | 1 |
| `booking-backend` | Medusa server + admin | `<api host>` → 9000 | 2–3 |
| `booking-worker` | Medusa worker (same image): emails, reminders, frees expired holds | none | 4 |
| `booking-storefront` | the booking shop | `<shop host>` → 8000 | 5 |


> **Shared core (plan §4–§5):** Booking services is in the root pnpm workspace (SC-1): every app builds with Docker Context Path `.` (the repo root) and also watches the root `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`. The steps below show these values. Production deploys from `release/booking-services`, which only you move. Details: `README.md` → *Shared core and release branches*.
---

## Step 0: Decide and prepare (about 5 minutes)

### A. Hostnames
1. Pick two hostnames, for example:
   - `<api host>` = `booking-api.<your-domain>`: backend and admin
   - `<shop host>` = `booking.<your-domain>`: the booking shop
2. At your DNS provider, create an **A record** for each one, pointing to the Dokploy server's IP: the same IP as the Ecommerce and POS staging.
3. **Replacing an older Booking staging?** You can keep its hostnames: leave them on the old project until Step 5 (use a **Generated** domain on the new backend meanwhile), then remove them from the old apps' **Networking** tab, **stop** those apps (keep them as the way back until Step 6 passes), add them to the new apps and redeploy.
4. **No DNS?** Use Dokploy's **Generated** domains instead. They are HTTP only, so write `http://` instead of `https://` everywhere below.

### B. Secrets
On your own computer, run this **six times**:
```bash
openssl rand -hex 32
```
Save each result in your password manager under these names:

| Name | Used as | On |
|---|---|---|
| A | `JWT_SECRET` | backend, worker |
| B | `COOKIE_SECRET` | backend, worker |
| C | `AUTH_MFA_ENCRYPTION_KEY` (never change it later) | backend, worker |
| D | `REVALIDATE_SECRET` | backend, worker, storefront |
| E | `SHOPPER_IP_SECRET` | backend, worker, storefront |
| F | `ORDER_ACCESS_SECRET` (guest order page) | backend, worker, storefront |

### C. Optional extras (recommended: later)
- S3 images, Resend email, Telegram alerts and ABA PayWay can all be added after the core passes.
- Without them, product images stay on the container's disk (lost on redeploy), and email and Telegram only write to the log. Customers then pay with Medusa's built-in **manual payment**, and every booking check still works.
- **PayWay is worth adding now** if you have the sandbox values from Ecommerce: then Step 6 also tests a real card payment and the refund on cancel. The same merchant ID and keys work here.
- Use a **separate** bucket (e.g. `booking-staging`) and Telegram group from the other shops.

### D. Shop name
The name shown in the shop's header, footer and page titles (e.g. "Siem Reap Spa"); empty = "Book Online". It goes into `NEXT_PUBLIC_SHOP_NAME` in Step 5.

**Reply with:** the two hostnames (or "generated domains"), and "extras now" or "extras later".

---

## Step 1: Project and databases (about 5 minutes)

### A. Project
1. Dokploy → **Projects** → **Create Project**.
2. Name: `booking-staging` → **Create**.

### B. Postgres
1. Open `booking-staging` → **Create** → **Database** → **PostgreSQL**.
2. Name: `booking-postgres`.
3. **Database Name:** `booking_services`. Keep the user and password Dokploy suggests.
4. **Create**, then **Deploy**.
5. **Connection** tab → **Internal connection** → copy the URL (it starts with `postgresql://`) into your password manager as **DB URL**.
6. Leave **Public access** **off** (external port empty). Setting a port opens port 5432 to the internet.

### C. Redis
1. **Create** → **Database** → **Redis**.
2. Name: `booking-redis` → **Create** → **Deploy**.
3. **Connection** tab → **Internal connection** → copy the URL (it starts with `redis://`) into your password manager as **REDIS URL**.

**Check:** both services show as running (green).

**Reply with:** "Step 1 done".

---

## Step 2: Backend server `booking-backend` (about 20 minutes, mostly build time)

### A. Create the app and connect the code
1. In `booking-staging`: **Create** → **Application** → name `booking-backend` → **Create**.
2. **Source** tab → **Provider: GitHub**:
   - Repository: `medusa-platform`
   - Branch: `main`
   - **Build Path:** `/` (just a slash)
   - Trigger Type: **On Push**
   - **Save**
3. **Build** tab → **Builder: Dockerfile**:
   - **Docker File:** `booking-services/backend/Dockerfile`
   - **Docker Context Path:** `.` (the repo root)
   - Docker Build Stage: leave empty
   - **Save**
4. **Watch Paths:** `booking-services/backend/**` (with `/**` at the end), `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, one per line → **Save**.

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
   INVITE_CODE_SECRET=               # optional; empty = COOKIE_SECRET signs invite codes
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
   ORDER_ACCESS_SECRET=<F>          # same on the storefront: a guest opens their own order page
   CLIENT_IP_HEADER=
   BOOKING_HOLD_MINUTES=15
   BOOKING_DEFAULT_TIMEZONE=Asia/Phnom_Penh
   BOOKING_CANCEL_HOURS=24
   ```
   The last three: a time is held 15 minutes while the customer pays, schedules are in Phnom Penh time, and a booking cancelled at least 24 hours before its start is refunded.
2. **Check two lines before saving:**
   - `DATABASE_URL` starts with `postgres`;
   - `REDIS_URL` starts with `redis`.

   Swapping them was the main mistake on the Ecommerce staging (F-012).
3. Generated domains: use `http://` in the five URLs.
4. Leave **Build arguments** empty → **Save**.

**Optional extras** (only if you said "extras now"). Add these lines below the block, with the meaning of each in `booking-services/backend/.env.example`. With PayWay, also do step 3.D:
```
# Product images (S3 / RustFS / SeaweedFS)
S3_FILE_URL=https://<public storage host>/<bucket>
S3_ACCESS_KEY_ID=<key>
S3_SECRET_ACCESS_KEY=<secret>
S3_REGION=us-east-1
S3_BUCKET=<bucket>
S3_ENDPOINT=<storage API URL>
S3_FORCE_PATH_STYLE=true
S3_ACL=false
# Order emails
RESEND_API_KEY=<Resend key>
RESEND_FROM=My Shop <orders@<verified domain>>
RESEND_FROM_ACCOUNT=My Shop <verify@<verified domain>>   # account emails (P1-18); empty = RESEND_FROM
# CAPTCHA (P1-21), server only; must match the storefront's NEXT_PUBLIC_CAPTCHA_PROVIDER.
# Set on the backend AND the worker. Provider setup: ecommerce/DOKPLOY_STAGING.md (CAPTCHA step).
CAPTCHA_PROVIDER=                 # recaptcha | turnstile | empty = off
CAPTCHA_SECRET_KEY=               # turnstile: secret key
RECAPTCHA_PROJECT_ID=             # recaptcha only
RECAPTCHA_API_KEY=                # recaptcha only
RECAPTCHA_SITE_KEY=               # recaptcha only: the key ID
# Sign in with Google (P1-20), backend AND worker; setup: ecommerce/DOKPLOY_STAGING.md "Sign in with Google".
# Leave empty to keep it off; then leave the storefront's NEXT_PUBLIC_GOOGLE_SIGN_IN empty too.
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=https://<storefront host>/api/auth/google/callback
# Staff Telegram alerts
# Bot token and chat ID: see "Telegram bot and chat ID, step by step" (alerts section)
TELEGRAM_BOT_TOKEN=<staff bot token>
TELEGRAM_CHAT_ID=<staff group id, negative>
# Staff bot /start answers a person's chat ID (TASKS P3-28): any long random
# string; after the first deploy run the setup script once (Step 6b).
TELEGRAM_STAFF_WEBHOOK_SECRET=<long random string>
# Customer Telegram updates (P1-17; refunds too, D16): a SEPARATE bot from the staff bot.
# Set on the backend AND the worker. After the first deploy, register its webhook once
# in the backend terminal, or pressing Start on the order page links nothing:
#   cd /app && docker-entrypoint.sh medusa exec ./src/scripts/telegram-set-webhook.js https://<api host>/telegram/webhook
# Check: https://api.telegram.org/bot<customer bot token>/getWebhookInfo shows that url (close the tab after).
TELEGRAM_CUSTOMER_BOT_TOKEN=<customer bot token>
TELEGRAM_CUSTOMER_BOT_USERNAME=<customer bot username, without @>
TELEGRAM_CUSTOMER_WEBHOOK_SECRET=<openssl rand -hex 32>
# ABA PayWay sandbox (empty API URL = sandbox)
PAYWAY_MERCHANT_ID=<merchant id>
PAYWAY_API_KEY=<the "Public Key" from ABA's email>
PAYWAY_API_URL=
PAYWAY_RETURN_URL=https://<api host>/hooks/payment/payway_payway
# ABA's RSA public key for automatic refunds (one line, "\n" for new lines)
PAYWAY_RSA_PUBLIC_KEY=<the RSA public key from ABA>
```

### C. Domain and Swarm settings
1. **Networking** tab → **Add domain**:
   - Host: `<api host>`, Path: `/`
   - **Container Port: `9000`**
   - HTTPS on, Certificate: **Let's Encrypt**
   - **Create**
2. **Deploy** tab → **Swarm** → **Advanced service spec** → **Health check**. **Test** needs exactly **two boxes**:
   - box 1: `CMD-SHELL`
   - box 2: `node -e "fetch('http://localhost:9000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`

   Then set:
   - Interval `30000000000`
   - Timeout `10000000000`
   - Start Period `120000000000`
   - Retries `3`
   - **Save**

   Don't paste a JSON array into one box, and don't use `CMD`. Both leave the app stuck in "Starting" (F-021).
3. **Update config:**
   - Parallelism `1`
   - Delay `10000000000`
   - Failure Action **Rollback**
   - Monitor `10000000000`
   - Max Failure Ratio `0`
   - Order **Start First**
   - **Save**

   **Failure Action** and **Order** show "Select…" again after saving. That's a Dokploy display quirk: the values are stored (F-020), and the number fields keeping their values show the save worked. To confirm, after the next deploy (Dokploy applies the setting then), run on the server:
   ```bash
   docker service inspect $(docker service ls --format '{{.Name}}' | grep booking-backend) --format '{{json .Spec.UpdateConfig}}'
   ```
   It must include `"FailureAction":"rollback"` and `"Order":"start-first"`. If they're missing, pick both dropdowns again, press **Save** (not **Clear**), and redeploy. The same check works for every app; use its name instead of `booking-backend`.
4. **Replicas:** `1`.

### D. Deploy and check
1. **Deploy**. The first build takes about 5–10 minutes.
2. **Logs** tab: near the end you see `Migrated` / `Completed successfully`, then `Server is ready on port: 9000`.
3. In the browser, open `https://<api host>/health`.

**Check:** the page shows **OK**.

**Reply with:**
- `<api host>`;
- what `/health` showed;
- if the deploy failed, the ~20 log lines around the first error. Logs never print the secrets.

---

## Step 3: Admin user, staging data and publishable key (about 10 minutes)

### A. First admin user
1. `booking-backend` → **Terminal** (icon at the top of the service panel). It opens a shell in the running container.
2. Run this, with your own email and a strong password:
   ```bash
   docker-entrypoint.sh medusa user -e <your-email> -p '<a strong password>'
   ```
3. **Check:** it prints that the user was created.

This email becomes the admin login. Use a different one for a shop account later (Step 6): an admin login blocks a shop account with the same email.

### B. Staging data
In the same terminal, run the two seeds, **one after the other**. This shop is booking-only (TASKS P3-19): no demo goods, no Europe region or warehouse, so `seed-initial-data.js` (demo goods and a Europe region) is **not** run.
```bash
docker-entrypoint.sh medusa exec ./src/scripts/seed.js
docker-entrypoint.sh medusa exec ./src/scripts/seed-booking-demo.js
```
- The first sets the store currencies to **USD** (default) + **KHR** and adds the Cambodia region (USD), the **Phnom Penh** stock location and "Phnom Penh Delivery".
- The second adds a service for every booking kind (A to G), each in its category, plus extras, passes, a quote-only service and event packages (Step 6b). The three used in Step 6:
  - **Appointments:** the service **Haircut** (30 min $8, 60 min $15) and the stylist **Sophea**, Monday to Saturday, 09:00–12:00 and 13:00–17:00 Phnom Penh time;
  - **Visits at your place** (P3-20): the service **Air conditioner service** (Cleaning 60 min $15, Repair visit 90 min $20) with the technician **Vannak**, Monday to Saturday, 08:00–12:00 and 13:00–17:00; booking it asks for the address and what needs doing;
  - **Table reservations:** the service **Table reservation** (a $5 deposit, 90 minutes) by **party size** 2, 4 or 6, with **Tables for 2** (4 tables), **Tables for 4** (3) and **Table for 6** (1), every day 11:00–14:00 and 17:00–22:00.

**Check:** both finish without an error. The last one ends with `Booking demo: service "Table reservation" with Tables for 2 (4), Tables for 4 (3), Table for 6 (1) created.` (A shop seeded before P3-19 already has the Haircut: running the second seed again adds only what is missing.)

**Check the store currency:** Admin → **Settings** → **Store**. **Default currency** must be **USD** and **Default region** **Cambodia**. If not, click **Edit** and set them. The Haircut has a USD price only, so with EUR the shop can't price it (TASKS F-086).

### C. Publishable key (for the online shop)
1. Open `https://<api host>/app` and log in with the admin from 3.A.
2. **Settings** → **Publishable API Keys**. There is one key.
3. Open it. Under **Sales Channels** it must list exactly **one** channel, **Default Sales Channel**. A key with two channels makes the shop's stock counts fail with a 400 (MEDUSA_SKILL §6).
4. Copy its token (`pk_…`). This one is not secret: it is built into the shop's public code.

### D. PayWay in the Cambodia region (only with PayWay)
Admin → **Settings** → **Regions** → **Cambodia** → **Payment providers**: add **payway** (`pp_payway_payway`) → **Save**. Without this the checkout shows no ABA PayWay option.

**Check:** you can log in to the admin; **Products** shows exactly **Haircut**, **Air conditioner service**, **Moving truck**, **Airport transfer**, **Bus Siem Reap to Phnom Penh**, **Angkor sunrise tour**, **Apsara dance show**, **Wedding tent**, **Guesthouse room** and **Table reservation**; **Products → Categories** shows **Appointments**, **Visits at your place**, **Trips**, **Departures**, **Rentals**, **Events** and **Table reservations**; the sidebar shows **Bookings**.

**Reply with:**
- "Step 3 done";
- the `pk_…` token. With it I check from here that the key sees the products.

---

## Step 4: Worker `booking-worker` (about 10 minutes)

### A. Create the app
1. **Create** → **Application** → name `booking-worker` → **Create**.
2. **General:**
   - Provider **GitHub**, Repository `medusa-platform`, Branch `main`;
   - **Build Path `/`**, Trigger **On Push**.
3. **Build** tab → **Builder: Dockerfile:**
   - Docker File `booking-services/backend/Dockerfile`
   - Docker Context Path `.` (the repo root)
4. **Watch Paths:** `booking-services/backend/**`, `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`. Never leave this box empty: an empty box redeploys the worker on every push (F-019).

### B. Environment
1. Copy **all** of `booking-backend`'s Environment Variables, including the three `BOOKING_*` lines and any optional extras. The worker sends the emails, Telegram alerts and booking reminders, and frees times whose hold ran out.
2. Change exactly these three lines:
   ```
   MEDUSA_WORKER_MODE=worker
   DISABLE_MEDUSA_ADMIN=true
   RUN_MIGRATIONS=false
   ```
3. **Save**.

### C. Swarm settings
1. **No domain**, and **no health check**: the worker isn't reachable from outside.
2. **Update config:** same as the backend (step 2.C.3), but Order **Stop First**, so there are never two workers at once → **Save**.

### D. Deploy and check
1. **Deploy**, only after `booking-backend` is healthy (the worker relies on its migrations).
2. **Logs** must show, with no errors:
   - `[entrypoint] Starting Medusa (worker mode: worker)`
   - Redis connected for `event-bus-redis`, `locking-redis` and `workflow-engine-redis`
   - `Server is ready on port: 9000`

**Reply with:** "Step 4 done", or the log lines around the first error.

---

## Step 5: Online shop `booking-storefront` (about 15 minutes)

### A. Create the app
1. **Create** → **Application** → name `booking-storefront` → **Create**.
2. **General:**
   - Provider **GitHub**, `medusa-platform`, `main`;
   - **Build Path `/`**, Trigger **On Push**.
3. **Build** tab → **Builder: Dockerfile:**
   - Docker File `booking-services/storefront/Dockerfile`
   - Docker Context Path `.` (the repo root)
4. **Watch Paths:** `booking-services/storefront/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`.

### B. Build arguments
These are built into the shop's code. Changing one later means **Redeploy**.
```
NEXT_PUBLIC_MEDUSA_BACKEND_URL=https://<api host>
NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=<pk_… from step 3.C>
NEXT_PUBLIC_BASE_URL=https://<shop host>
NEXT_PUBLIC_DEFAULT_REGION=kh
NEXT_PUBLIC_SHOP_NAME=<your shop's name>
NEXT_PUBLIC_STRIPE_KEY=
NEXT_PUBLIC_CAPTCHA_PROVIDER=
NEXT_PUBLIC_CAPTCHA_SITE_KEY=
NEXT_PUBLIC_GOOGLE_SIGN_IN=       # P1-20: true only when the backend has GOOGLE_CLIENT_ID/SECRET/CALLBACK_URL (build arg); setup: ecommerce/DOKPLOY_STAGING.md "Sign in with Google"
S3_IMAGE_HOSTNAME=
S3_IMAGE_PATHNAME=/**
NEXT_PUBLIC_MANUAL_PAYMENT_LABEL=
NEXT_PUBLIC_CONTACT_URL=
```
`NEXT_PUBLIC_SHOP_NAME` is shown in the header, footer and page titles (empty = "Book Online"). `NEXT_PUBLIC_MANUAL_PAYMENT_LABEL` names the manual payment (empty = "Pay later (cash or bank transfer)") and `NEXT_PUBLIC_CONTACT_URL` adds a contact link to the order help (empty = none); both arrive with PR #95. If you set up S3, put the **host part** of `S3_FILE_URL` in `S3_IMAGE_HOSTNAME`. A typo in any of these shows up later only as a 500 on every page (F-016), so check them twice.

### C. Variables (runtime)
```
NODE_ENV=production
PORT=8000
MEDUSA_BACKEND_URL=https://<api host>
REVALIDATE_SECRET=<D>
SHOPPER_IP_SECRET=<E>
ORDER_ACCESS_SECRET=<F>
CLIENT_IP_HEADER=
```
→ **Save**.

### D. Domain and Swarm settings
1. **Networking** tab → **Add domain**: `<shop host>`, Path `/`, **Container Port `8000`**, HTTPS on, Let's Encrypt.
2. **Advanced service spec** → **Health check**, two boxes:
   - box 1: `CMD-SHELL`
   - box 2: `node -e "fetch('http://localhost:8000/favicon.ico').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`

   Interval `30000000000`, Timeout `10000000000`, Start Period `60000000000`, Retries `3` → **Save**.
3. **Update config:** same as the backend (Start First, Rollback).

### E. Deploy and check
1. **Deploy** (about 5 minutes).
2. Open `https://<shop host>/`.

**Check:** it redirects to `/kh`: your shop name, "Choose a service, pick a free time and book it online.", then the kinds (**Appointments**, **Visits at your place**, …, **Table reservations**), each service with a **Book** button. The footer shows your shop name; no "Medusa", GitHub or "Powered by". On the server, `docker ps --filter name=booking- --format '{{.Names}} {{.Status}}'` shows backend and storefront `(healthy)`, worker `Up`.

**Reply with:** `<shop host>`, and "Step 5 done" or what you see instead.

---

## Step 5b: Provider portal `booking-provider-portal` (TASKS P3-32, about 15 minutes)
Staff and partners sign in here. Pick a host for it, e.g. `providers.<your domain>`, and point its DNS at the server like the others.

### A. Create the app
1. **Create** → **Application** → name `booking-provider-portal` → **Create**.
2. **General:** Provider **GitHub**, `medusa-platform`, `main`; **Build Path `/`**, Trigger **On Push**.
3. **Build** tab → **Builder: Dockerfile:** Docker File `booking-services/provider-portal/Dockerfile`, Docker Context Path `.`.
4. **Watch Paths:** `booking-services/provider-portal/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`.

### B. Variables (runtime; no build arguments needed)
```
NODE_ENV=production
PORT=3000
MEDUSA_BACKEND_URL=https://<api host>
COOKIE_SECRET=<a new random value: openssl rand -hex 32>
SHOPPER_IP_SECRET=<E>
CLIENT_IP_HEADER=
NEXT_PUBLIC_BASE_URL=https://<portal host>
```
→ **Save**. `NEXT_PUBLIC_BASE_URL` is the portal's own public address: it is a runtime variable (not a build argument) and the portal builds its sign-out and sign-in redirects from it. `COOKIE_SECRET` is this portal's own, not the backend's.

### C. Domain and Swarm settings
1. **Networking** tab → **Add domain**: `<portal host>`, Path `/`, **Container Port `3000`**, HTTPS on, Let's Encrypt.
2. **Advanced service spec** → **Health check**: box 1 `CMD-SHELL`, box 2 `node -e "fetch('http://localhost:3000/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`; Interval `30000000000`, Timeout `10000000000`, Start Period `60000000000`, Retries `3`. **Update config:** as the backend.

### D. Tell the backend about it
In **booking-backend** and **booking-worker** → **Environment**, set (the worker sends the emails, so it needs them too):
```
PROVIDER_CORS=https://<portal host>
PROVIDER_PORTAL_URL=https://<portal host>
BOOKING_DEFAULT_COMMISSION_RATE=10
BOOKING_PAYOUT_DAY=1
```
`BOOKING_DEFAULT_COMMISSION_RATE` is the shop's cut of a partner booking when the partner has no rate of their own; `BOOKING_PAYOUT_DAY` is the day of the month the worker makes last month's partner payouts (TASKS P3-33).
and add `,https://<portal host>` to the end of `AUTH_CORS` on the backend. **Save**, then **Deploy** the backend and the worker.

### E. Deploy and check
1. **Deploy** `booking-provider-portal` (about 5 minutes).
2. Admin → **Providers** → invite a staff member for **Sophea** with an email you can read → note the **invite code**.
3. Open `https://<portal host>` → **I have an invite code** → that email, the code, a new password → **Set password**. It asks you to confirm the email: without Resend, `booking-worker` → **Logs** → search `auth-verify-email` → open the `url` from that line.
4. Sign in: the **Calendar** shows Sophea's day; add a **walk-in** and cancel it.

**Check:** sign-in works, the walk-in shows in the admin's **Bookings** for Sophea too.

**Reply with:** `<portal host>`, and "Step 5b done" or what you see instead.

---

## Step 6: Book a time, pay, cancel (about 15 minutes)

### A. A customer account
A booking belongs to the customer who is signed in when they book, so sign up **first**. A guest can book, but can't cancel online.
1. Open `https://<shop host>/kh` → **Account** → join with an email you can read, **not the admin email** ("An account with … already exists"; with Gmail, `you+spa@gmail.com` reaches the same inbox).
2. Confirm the email:
   - **with Resend:** open the link in the email;
   - **without Resend:** `booking-worker` → **Logs** → search `auth-verify-email` (if nothing, the `booking-backend` logs) → the line reads `Attempting to send a notification to: '<email>' … with template: 'auth-verify-email' and data: '{"url":"https://<shop host>/…/verify-account?…", …}'`; copy the `url` value (from `https://` to the closing `"`) and open it in the same browser.
3. Sign in.

### B. A booking in the shop
1. Still signed in: the home page lists **Appointments**, **Visits at your place**, **Trips**, **Departures**, **Rentals**, **Events** and **Table reservations**. Under Appointments, **Haircut** → **Book**.
2. Pick **Length** `30 min`, a **Day** at least two days ahead (Monday to Saturday), and a **Time** → book. The page says the time is held for you while you check out.
3. Go to the cart → **Checkout**. A service needs no address or delivery: check **First name**, **Last name** and **Email**.
4. Pay:
   - **with PayWay:** choose **ABA PayWay** and use the sandbox **Mastercard 5156 8399 3770 6777**, exp **01/30**, CVV **993** (no 3D Secure);
   - **without PayWay:** choose the manual payment.
5. Note the **order number** on the confirmation page.

**Check:**
- Admin → **Bookings** → resource **Sophea** → that day: the booking shows at that time.
- Back in the shop, the same day no longer offers that time.

### B2. A table (kind G)
1. Home page → **Table reservations** → **Book** → **Party size** `4 people` → a **Day** at least two days ahead → a **Time** (e.g. 18:30) → **Book 18:30**. The cart shows the table, the day and time, $5.00, and **no shipping line**.
2. Check out and pay as in B.3–B.4. The page says **"Your booking is confirmed."** Note the order number.

**Check:** Admin → **Bookings** → **Tables for 4** on that day: the booking at its time. In the shop, that day and time still offers **Tables for 4** (3 of the 4 tables are free).

### C. Walk-in from the admin
1. Admin → **Bookings** → **Sophea** → **Walk-in booking**: another time that day, **Minutes** `30` → book.

**Check:** "Walk-in booked." and the calendar shows both bookings.

### D. Customer cancels
1. In the shop: **Account** → **Bookings**.
2. The booking from B is under **Upcoming** → **Cancel**.

**Check:**
- It moves to **Past and cancelled**, and the time is free again in the shop.
- **With PayWay:** the start is more than 24 hours away, so the order shows a **refund** in the admin (and later in the PayWay portal).

**Reply with:**
- the two order numbers;
- "booked, walk-in, cancelled" or what went wrong at which step;
- with PayWay: whether the admin shows the refund.

---

## Step 6b: The booking kinds and shared features (TASKS P3-20 to P3-30, about 45 minutes)

The demo seed (Step 3 B) creates a service for every kind. Sign in to the shop as a test customer, then try each; the admin pages named are in the left menu.

1. **Visit at your place:** "Air conditioner service": the address and the problem are asked; the admin **Bookings** card shows the address.
2. **Trips:** "Moving truck" (hours, two addresses) and "Airport transfer" (zones). The order email shows the time and both addresses under the line.
3. **Departures:** "Bus Siem Reap to Phnom Penh" with 3 seats: the header cart says "Cart (1)".
4. **Rentals:** "Wedding tent" for a day: 50% deposit at checkout, **Mark as paid** on the order for the rest.
5. **Event tickets:** "Apsara dance show": the order page shows each code with its QR code; **Tickets** lets one in once.
6. **Extras:** the truck with packing boxes; the tent and the show offer extras too when their product Metadata `extras` lists them.
7. **Quote:** "Full house move": ask, price it in **Quotes**, accept in Account → Quotes, pay.
8. **Assign and reschedule:** in **Bookings**, **Move** a booking to another calendar; set a calendar's "Telegram chat for jobs". Telegram setup for the staff bot, once:
   ```
   cd /app && docker-entrypoint.sh medusa exec ./src/scripts/telegram-set-staff-webhook.js https://<api host>/telegram/staff-webhook
   ```
   (in the backend container's console). Then send `/start` to the staff bot privately: it answers your chat ID.
9. **Waitlist:** give a calendar a day off; on that day the service offers **Join the waitlist**; remove the day off; within 15 minutes the worker emails a free time (**Waitlist** in the admin lists who waits).
10. **Reviews:** an hour after a paid booking ends, the worker emails a review request; write one, reply in **Reviews**; the service card shows the stars.
11. **Passes:** buy "Haircut 5-pack", book a haircut with **Use my pass** ($0); **Passes** in the admin.
12. **Every week:** book a haircut "every week × 4" (or every 2 weeks, or monthly); **Cancel the rest** in the account.
13. **Event packages:** "Small wedding" on a date (30% now, then two instalments); "Build your event" à la carte; admin **Events**: move it to another date, then cancel it (the customer gets one email each time). A partner adds a package from their own services in the provider portal (**Packages**).

Write down anything that looks wrong with the step number.

## Step 7: What I check from here
With your two hosts, the `pk_…` key and the order number, I check:

| Check | Pass |
|---|---|
| `https://<api host>/health` | 200 `OK` |
| `https://<api host>/app/` | 200 |
| `/store/products` with your key | the services of Step 3's check, among them **Haircut** (`HAIRCUT-30`, `HAIRCUT-60`) and **Table reservation** (`TABLE-2`, `TABLE-4`, `TABLE-6`), each in its kind's category |
| `/store/booking/slots` for `TABLE-4`, any day | 90-minute times at 11:00, 12:30, 17:00, 18:30 and 20:00 Phnom Penh time, 3 tables free each |
| `/store/booking/slots` for Haircut, the day of Step 6 | free times inside 09:00–12:00 and 13:00–17:00; the walk-in's time is taken, the cancelled time free again |
| `https://<shop host>/kh`, `/kh/products/haircut` and `/kh/products/table-reservation` | render; the home page lists the kinds with **Book** buttons; no "Medusa Store" or shipping text |
| CORS | API accepts the shop origin, refuses a foreign one |

The same checks, plus the booking, portal, email, Telegram, PayWay and security scenarios, run against a copy of this staging on a Mac: `scripts/staging-local.sh booking-services up`, then `... e2e` (`docs/STAGING_LOCAL.md`, Booking Services). The two Telegram webhooks (`telegram-set-webhook.js`, `telegram-set-staff-webhook.js`) are set after Step 3 once the bot variables exist.

---

## Step 8: Each app redeployed alone (independence, about 15 minutes)
For each app below:
1. Open the app → click **Deploy** and wait until it's done.
2. Open the **Deployments** tab of the **other two** apps. None may show a new entry.
3. Check that the shop and `https://<api host>/health` still answer.

Order:
1. `booking-storefront`
2. `booking-worker`
3. `booking-backend`

**Reply with** one line per app, e.g. "storefront alone: others unchanged, all OK".

The automatic **rollback** was proven once for the whole repo in P0-19. These apps use the same Swarm settings, so it isn't repeated here.

**Alerts (pre-deploy audit E-A3).** Dokploy can message you when something goes wrong, so you hear about it before a customer does. Menu and event names checked against the Dokploy **v0.32.0** source (`handle-notifications.tsx`).

1. Dokploy → **Settings → Notifications** → add a **Telegram** notification. Use the staff group: bot token and chat ID as in `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`, or a separate alerts bot. How to create the bot and find the chat ID: *Telegram bot and chat ID, step by step* below. (Slack, Discord, email, Gotify, ntfy and Lark also work.)
2. Turn on **Build failed**, **App deployed**, **Database backup**, **Dokploy restarted** (and **Volume backup** if you use volume backups).
3. **Check:** the next deploy posts a message to the group, and so does the next database backup (02:00 Cambodia).
4. **App down:** Dokploy has no "app is down" notification. A health check that fails during a deploy rolls back (`FailureAction: rollback`), but a container that dies later only restarts. For an alert, an outside uptime check must call `https://<api host>/health` and the shop every 1–5 minutes. That is a new service: the owner decides and it is recorded in `docs/TASKS.md` (pre-deploy audit E-A3).

**Already on** for the Ecommerce and POS staging (2026-11-14)? Dokploy's notifications cover every project on the server, so there's nothing to add. Otherwise:

**Reply with** "alerts on" and which events you turned on.

#### Telegram bot and chat ID, step by step
You need two values: a **bot token** (the bot's password) and the **chat ID** of the group the bot writes to. The same pair goes into the backend's `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` and into Dokploy's alert. Skip A and B if the staff bot and group already exist.

**A. Create the bot (about 2 minutes)**
1. In Telegram, search **@BotFather** (blue tick) → **Start**.
2. Send `/newbot`.
3. Name: anything, e.g. `My Shop Staff`.
4. Username: must end in `bot` and be free, e.g. `myshop_staff_bot`.
5. BotFather answers with a **token** like `123456789:AAH…`. That's `TELEGRAM_BOT_TOKEN`. Keep it secret: never paste it in a chat or a screenshot. If it leaks, send BotFather `/revoke`, pick the bot, and update the backend env and the Dokploy alert with the new token.

**B. Create the staff group and add the bot**
1. Telegram → **New Group** → add yourself and the staff → name it, e.g. `My Shop Staff`.
2. Group → **Add members** → search the bot's username → add it.

**C. Find the chat ID**
1. In the group, send `/start@<bot username>`, e.g. `/start@myshop_staff_bot`. By default a bot in a group only sees commands, so a plain "hello" isn't enough.
2. On your computer, open this address in a browser, with your token in place of `<token>`:
   `https://api.telegram.org/bot<token>/getUpdates`
3. Look for `"chat":{"id":-…` with your group's `"title"`. That number, **minus sign included**, is `TELEGRAM_CHAT_ID`. Normal groups look like `-4123456789`; bigger groups (supergroups) like `-1001234567890`.
4. If you see `"result":[]`, send the `/start@…` message again and reload the page.
5. If you see `409` / `Conflict`, the bot has a webhook. Use the staff bot here, never the customer bot (`TELEGRAM_CUSTOMER_BOT_TOKEN`), which uses one.
6. If you see `"migrate_to_chat_id"`, the group became a supergroup: use that new number instead.
7. Close the browser tab: the address contains your token.

**D. Add the alert in Dokploy**
1. Dokploy → **Settings → Notifications** → **Add notification** → choose **Telegram**.
2. **Name**: e.g. `Staff alerts`. **Bot Token**: the token from A. **Chat ID**: the number from C. **Message Thread ID**: leave empty (only for groups with Topics).
3. Click **Send test**. A test message must appear in the group. Then click **Add notification**.
After this the results go into `docs/TASKS.md` → P3-18 (then the old Booking staging project, if any, can be deleted), and Phase 3 closes.

---

## Step 9: If something fails
1. Send the deployment's **log lines around the error**: the app → **Deployments** → the failed one → **View**.
2. Don't retry with changed settings first (`docs/DEV_FLOW.md` §6). We find the cause together.

Known causes:

| Symptom | Likely cause | Fix |
|---|---|---|
| Bad Gateway on the API; `Knex: Timeout acquiring a connection` | `DATABASE_URL` and `REDIS_URL` swapped or wrong (F-012) | fix step 2.B, redeploy |
| Every shop page 500 | typo in a storefront **build-time** argument (F-016) | fix step 5.B, **Redeploy** |
| Shop shows no products | wrong publishable key, or the key has two sales channels (F-017) | step 3.C, then 5.B and Rebuild |
| App stuck in "Starting" / never healthy | health check in one box, or `CMD` instead of `CMD-SHELL` (F-021) | redo the two boxes |
| Worker redeploys on every push | its Watch Paths box is empty (F-019) | step 4.A.4 |
| Haircut has no price, or prices in € | store default currency or region not USD / Cambodia (F-086) | step 3.B check |
| "No free times on this day" every day | the day is a Sunday or in the past, or `seed-booking-demo` didn't run | another day, or step 3.B |
| Checkout shows no ABA PayWay | PayWay not added to the Cambodia region | step 3.D |
| The same time is "no longer available" right after you removed it from your cart | fixed in F-260: removing the line now frees the time at once (before, it stayed held up to 15 minutes) | redeploy `booking-backend` and `booking-worker` |
| A customer cancelled and got no email | by design: a customer's own cancel sends no email (the shop shows it, and the staff get the refund alert); a **staff** cancel emails "… cancelled" | none |
| Staff invitation: "Staff are invited for a staff resource that has no provider yet." | a staff calendar takes one invitation | create a new calendar (Bookings → Resource) for the next person |
| The staff member's confirmation link opens the portal, not the shop | by design: the link is `<portal host>/verify-account` | none |
| A held time stays taken after the customer left | the worker isn't running (it frees expired holds) | step 4 |

---

## Backups and restore (TASKS P1-09)

Backups hold customer names, phones, addresses and orders: treat the bucket and its key like a password. The full background (why each setting, the RustFS and Dokploy issues found on the Ecommerce staging) is in `../ecommerce/DOKPLOY_STAGING.md` §7; the steps below are complete for this project.

### A. Storage: a private bucket and its own key
1. **Bucket:** in your S3 storage (RustFS), a bucket for this shop's backups only, e.g. `booking-backups`. **Private**: no public-read policy. Never the shop's image bucket.
2. **Key** that reaches only that bucket: `s3:ListBucket` on `arn:aws:s3:::<bucket>`; `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:AbortMultipartUpload` on `arn:aws:s3:::<bucket>/*`.
3. Dokploy → **Settings → S3 Destinations → Add destination** (e.g. `booking-backups-s3`): Provider **Any other S3 compatible provider**, the key, **Bucket** `<bucket>`, **Region** `us-east-1`, **Endpoint** the storage's S3 API address, **Additional Flags** `--streaming-upload-cutoff=200M` (needed for RustFS before 1.0.0). **Test** must succeed; it only lists the bucket, so do the manual run in B.

### B. The backup
1. **booking-postgres** → **Backups** → **Add backup**: the destination from A; **Database** `booking_services` (the Database Name, not the service name); Schedule `0 19 * * *` (02:00 Cambodia); Prefix Destination `booking-staging` (no leading `/`); Keep the latest `14`; Enabled on.
2. Files land in `<bucket>/<postgres service name>/<prefix>/<UTC time>.sql.gz`: a gzipped `pg_dump -Fc`, restored with `pg_restore`.
3. **Manual run** (▶ on the backup row), then on the server:
   ```bash
   f=$(ls -t /etc/dokploy/logs/backup-*/*.log | head -1); grep -v -i "secret\|access-key" "$f" | tail -8
   ```
   **Check:** it ends with `✅ Backup uploaded to S3 successfully`, and the file is in the bucket. Never paste an unfiltered backup log: Dokploy before v0.29.9 prints the S3 keys in its own log.

### C. Restore test (before real orders)
Restores into a **throwaway** database; the live one is not touched.
1. **Create → Database → PostgreSQL**: name `booking-restore-test`, Database Name `booking_services`, the same Postgres image as `booking-postgres` → **Create** → **Deploy**. `docker service ls | grep -i restore` must show `1/1`.
2. Open **`booking-restore-test`** (check the name at the top: never the live service) → **Backups → Restore Backup**: the destination, the newest file (type `<postgres service name>/` in the search box), Database Name `booking_services` → **Restore**. **Check:** `Restore completed successfully!`.
3. On the server:
   ```bash
   c=$(docker ps --format '{{.Names}}' | grep restoretest | head -1); docker exec "$c" sh -c 'psql -U "$POSTGRES_USER" -d booking_services -c "select count(*) as orders, max(display_id) as last_order from \"order\";"'
   ```
   **Check:** `last_order` equals the newest order in the admin at the backup time.
4. **Delete** `booking-restore-test` (it holds customer data).

**Reply with:** "backup and restore OK" and the `last_order` number.

### D. Real disaster recovery
Only when the live data is lost or broken: **booking-postgres → Backups → Restore Backup** replaces the live database with the chosen file.
1. **Stop** `booking-backend` and `booking-worker`. 2. Note what is lost (everything after the backup time). 3. Restore. 4. **Deploy** the backend, then the worker. 5. Check `/health` and the latest order in the admin.

Practice it on staging first, never first on production.

---

## Production

Production is a **separate Dokploy project `booking`**, built with the steps of this runbook using production values, from Branch **`release/booking-services`** (only you move it; `README.md` → *Shared core and release branches*). This section adds only what staging doesn't need; the Ecommerce runbook §11 is the worked example.

### 1. Before you start
- [ ] Dokploy v0.29.9 or newer (**Settings → Web Server → Update**), then rotate the backup key once.
- [ ] Server hardened (plan §8.1): SSH-key login only, no root password login, no public Postgres port, OS updates applied.
- [ ] The commit to release is green in CI and passed this runbook's checks on staging.
- [ ] Release order (plan §8.2, D15): Ecommerce, then POS, then the other four, each after 24 hours of a clean run of the one before.

### 2. Values to collect (fresh; never copy a staging value)
- [ ] **Domains** for the backend, `booking-storefront`, `booking-provider-portal`, with DNS at the Dokploy server.
- [ ] **Secrets**, each `openssl rand -hex 32`: `JWT_SECRET`, `COOKIE_SECRET`, `AUTH_MFA_ENCRYPTION_KEY`, `REVALIDATE_SECRET`, `SHOPPER_IP_SECRET`, `ORDER_ACCESS_SECRET`, `TELEGRAM_STAFF_WEBHOOK_SECRET`, the provider portal's own `COOKIE_SECRET`. Shared values (`SHOPPER_IP_SECRET`, `REVALIDATE_SECRET`, `ORDER_ACCESS_SECRET`) match on every app that uses them.
- [ ] **Live ABA PayWay** (if used): `PAYWAY_MERCHANT_ID`, `PAYWAY_API_KEY`, the live `PAYWAY_RSA_PUBLIC_KEY`, `PAYWAY_API_URL=https://checkout.payway.com.kh`, `PAYWAY_RETURN_URL` on the production API host; ABA has whitelisted the production hosts and the server IP.
- [ ] **Storage:** a production image bucket and key, and a separate private backup bucket and key (Backups A).
- [ ] **Services:** Resend, Telegram (staff and customer bots), CAPTCHA keys for the shop host, a production Google client if Google sign-in is on. Each with its own production key or bot.

### 3. Deploy
1. Build the project with this runbook's steps, **Replicas = 1** on the backend and worker (plan R-h; the sign-in limits are in memory, F-203), Branch `release/booking-services` on every app.
2. Set up the backup (Backups A–B, Prefix `booking`) and do the restore test (C) **before** taking real orders.
3. Check: `scripts/test/deploy-check.sh https://<api host> https://<shop host> <pk_…>` passes; at checkout press **Cancel** on the PayWay page (pay for real only on purpose, then refund it).
4. Record the date, commit and ✅ in `docs/TASKS.md`.

### 4. Every later release (plan §8.2)
1. Staging first, with its checks. 2. **Back up production** (▶ on the backup row). 3. Move `release/booking-services` (from your own terminal):
   ```bash
   git fetch origin && git push origin origin/main:refs/heads/release/booking-services
   ```
4. Check `/health` and the shop.

**Rollback:** move `release/booking-services` back to the previous release (`README.md` → *Rollback*), plus `medusa db:rollback` of the migrated modules or a restore of the backup taken in step 2.
