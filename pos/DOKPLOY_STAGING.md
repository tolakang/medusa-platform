# Runbook: `pos-staging` on Dokploy (TASKS P2-14)

> Dokploy menu names checked against the v0.32.0 source on 2026-12-25 (not yet clicked through on a server). Dated test results below were seen on the older dashboard.

A click-by-click setup of the POS category on a Dokploy **staging** project. You don't need any other runbook. Do the steps **in order**. Each step ends with **Check** (what you should see) and **Reply with** (what to send so I can verify from here). Field names are Dokploy's own. They were verified on the Ecommerce staging, findings F-011, F-012, F-016, F-017, F-019, F-020 and F-021 (`../ecommerce/DOKPLOY_STAGING.md`).

A copy of this setup runs on your Mac, so most steps and checks can be tried first: `docs/STAGING_LOCAL.md` (POS section), `scripts/staging-local.sh pos up`. It found F-255 (the two additions below: `POS_APP_URL` and the PayWay region step).

**Never paste secret values** in chat: keys, passwords, connection URLs, tokens. When a check needs one, the command prints only its length.

When you're done you have one Dokploy project, `pos-staging`, with **6 services**:

| Service | What it is | Domain → container port | Step |
|---|---|---|---|
| `pos-postgres` | database `pos` | none | 1 |
| `pos-redis` | cache, events, locks | none | 1 |
| `pos-backend` | Medusa server + admin | `<api host>` → 9000 | 2–3 |
| `pos-worker` | Medusa worker (same image) | none | 4 |
| `pos-storefront` | online shop | `<shop host>` → 8000 | 5 |
| `pos-pos-app` | till app (PWA) | `<till host>` → 3000 | 6 |


## Fast path (new staging from zero)
1. Step 0: repo access, three hostnames, seven secrets.
2. Step 1: project, Postgres, Redis.
3. Step 2: backend, deploy, `/health`.
4. Step 3: admin user, `seed.js` then `seed-initial-data.js`, store currency check, copy the `pk_` key.
5. Step 4: worker.
6. Steps 5 and 6: online shop and till; check the till reaches the backend.
7. Step 7: stock, register, cashier, one till sale, close the shift.
8. Steps 8 and 9: checks from here, each app redeployed alone; merge a small PR and see POS redeploy by itself. Record results in `docs/TASKS.md`.

> **Shared core (plan §4–§5):** POS is in the root pnpm workspace (SC-1): every app builds with Docker Context Path `.` (the repo root) and also watches the root `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`. The steps below show these values. Production deploys from `release/pos`, which only you move. Details: `README.md` → *Shared core and release branches*.
---

## Step 0: Decide and prepare (about 5 minutes)

### A. Hostnames
1. Pick three hostnames, for example:
   - `<api host>` = `api.pos-staging.<your-domain>`: backend and admin
   - `<shop host>` = `shop.pos-staging.<your-domain>`: online shop
   - `<till host>` = `pos.pos-staging.<your-domain>`: till app
2. At your DNS provider, create an **A record** for each one, pointing to the Dokploy server's IP. That's the same IP the Ecommerce staging uses.
3. **No DNS?** Use Dokploy's **Generated** domains instead. They are HTTP only, so write `http://` instead of `https://` everywhere below.
4. **Reusing hostnames** of an older project (e.g. the old POS staging) is fine: use a **Generated** domain until all apps are saved, then remove the hostnames from the older apps' **Networking** tab, add them here, and **stop** (don't delete yet) the older apps: they are the way back until Step 7 passes. Don't deploy the shop or the till before their hostnames point here.
5. **Repo access:** if `medusa-platform` isn't in the Dokploy **Repository** dropdown: GitHub → **Settings → Applications → Installed GitHub Apps** → the Dokploy app → **Configure** → **Repository access** → add `medusa-platform`.
6. **Project name:** one no other Dokploy project uses (e.g. `pos-stg`).

### B. Secrets
On your own computer, run this **seven times**:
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
| E | `SHOPPER_IP_SECRET` | backend, worker, storefront, till app |
| G | `ORDER_ACCESS_SECRET` (guest order page) | backend, worker, storefront |
| F | `COOKIE_SECRET` of the till app (not the same as B) | till app |

### C. Optional extras (recommended: later)
- S3 images, Resend email, Telegram alerts and ABA PayWay can all be added after the core passes.
- Without them, product images stay on the container's disk (lost on redeploy), and email and Telegram only write to the log. Every POS check still works.
- If you add them later, use **separate** ones from Ecommerce: their own bucket (e.g. `pos-staging`) and their own Telegram group.

**Reply with:** the three hostnames (or "generated domains"), and "extras now" or "extras later".

---

## Step 1: Project and databases (about 5 minutes)

### A. Project
1. Dokploy → **Projects** → **Create Project**.
2. Name: `pos-staging` → **Create**.

### B. Postgres
1. Open `pos-staging` → **Create** → **Database** → **PostgreSQL**.
2. Name: `pos-postgres`.
3. **Database Name:** `pos`. Keep the user and password Dokploy suggests.
4. **Create**, then **Deploy**.
5. **Connection** tab → **Internal connection** → copy the URL (it starts with `postgresql://`) into your password manager as **DB URL**.
6. Leave **Public access** **off** (external port empty). Setting a port opens port 5432 to the internet.

### C. Redis
1. **Create** → **Database** → **Redis**.
2. Name: `pos-redis` → **Create** → **Deploy**.
3. **Connection** tab → **Internal connection** → copy the URL (it starts with `redis://`) into your password manager as **REDIS URL**.

**Check:** both services show as running (green).

**Reply with:** "Step 1 done".

---

## Step 2: Backend server `pos-backend` (about 20 minutes, mostly build time)

### A. Create the app and connect the code
1. In `pos-staging`: **Create** → **Application** → name `pos-backend` → **Create**.
2. **Source** tab → **Provider: GitHub**:
   - Repository: `medusa-platform`
   - Branch: `main`
   - **Build Path:** `/` (just a slash)
   - Trigger Type: **On Push**
   - **Save**
3. **Build** tab → **Builder: Dockerfile**:
   - **Docker File:** `pos/backend/Dockerfile`
   - **Docker Context Path:** `.` (the repo root)
   - Docker Build Stage: leave empty
   - **Save**
4. **Watch Paths:** `pos/backend/**` (with `/**` at the end), `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, one per line → **Save**.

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
   AUTH_CORS=https://<api host>,https://<shop host>,https://<till host>
   POS_CORS=https://<till host>
   POS_APP_URL=https://<till host>   # where the cashier's reset link opens (email and the admin's "Reset link"); empty = the first POS_CORS origin
   MEDUSA_BACKEND_URL=
   DISABLE_MEDUSA_ADMIN=false
   MEDUSA_WORKER_MODE=server
   RUN_MIGRATIONS=true
   STOREFRONT_URL=https://<shop host>
   REVALIDATE_SECRET=<D>
   SHOPPER_IP_SECRET=<E>
   ORDER_ACCESS_SECRET=<G>          # same on the storefront: a guest opens their own order page
   CLIENT_IP_HEADER=
   ```
2. **Check two lines before saving:**
   - `DATABASE_URL` starts with `postgres`;
   - `REDIS_URL` starts with `redis`.

   Swapping them was the main mistake on the Ecommerce staging (F-012).
3. Generated domains: use `http://` in every URL above.
4. Leave **Build arguments** empty → **Save**.

**Optional extras** (only if you said "extras now"). Add these lines below the block, with the meaning of each in `pos/backend/.env.example`:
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
# Staff Telegram alerts
# Bot token and chat ID: see "Telegram bot and chat ID, step by step" (alerts section)
TELEGRAM_BOT_TOKEN=<staff bot token>
TELEGRAM_CHAT_ID=<staff group id, negative>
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
**Then add PayWay to the region (F-255).** The settings above only register the provider; a region lists its own payment providers, and `seed.js` gives Cambodia only the system one, so the shop's checkout would still offer just "Pay later". Admin → **Settings** → **Regions** → **Cambodia** → **⋯** → **Edit** → **Payment providers**: tick **ABA PayWay** (`pp_payway_payway`) next to the system provider → **Save**. Check: the shop's checkout lists **ABA PayWay** next to the pay-later option. Do it again for any region you add. The till never uses it (it records cash, card and QR with the system provider).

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
   docker service inspect $(docker service ls --format '{{.Name}}' | grep pos-backend) --format '{{json .Spec.UpdateConfig}}'
   ```
   It must include `"FailureAction":"rollback"` and `"Order":"start-first"`. If they're missing, pick both dropdowns again, press **Save** (not **Clear**), and redeploy. The same check works for every app; use its name instead of `pos-backend`.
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
1. `pos-backend` → **Terminal** (icon at the top of the service panel). It opens a shell in the running container.
2. Run this, with your own email and a strong password:
   ```bash
   docker-entrypoint.sh medusa user -e <your-email> -p '<a strong password>'
   ```
3. **Check:** it prints that the user was created.

### B. Staging data
The seeds come from `packages/medusa-core/src/scripts` (the app's `src/scripts/*.ts` are one-line re-exports). In the same terminal, **one after the other**:
```bash
docker-entrypoint.sh medusa exec ./src/scripts/seed.js
docker-entrypoint.sh medusa exec ./src/scripts/seed-initial-data.js
```
- `seed.js` (always): the Cambodia region, store currencies USD (default) + KHR, the **Phnom Penh** stock location in the default sales channel, and "Phnom Penh Delivery". Safe to re-run.
- `seed-initial-data.js` (optional, but Step 7 uses its `SHIRT-L-BLACK`): a Europe region, the European Warehouse and 4 demo products. It keeps the store's default currency (F-101).
- Optional, after `seed-initial-data.js`: `seed-demo-products.js` adds 50 more demo products.

**Check:** both finish without an error.

**Check the store currency:** Admin → **Settings** → **Store**. **Default currency** must be **USD**, KHR must be listed, and **Default region** **Cambodia**. If not, click **Edit** and set them. The till opens each shift in the store's default currency, so with EUR every sale is in € (TASKS F-086). A database seeded before the F-101 fix has EUR as the default and no KHR: set USD as the default and add KHR back.

### C. Publishable key (for the online shop)
1. Open `https://<api host>/app` and log in with the admin from 3.A.
2. **Settings** → **Publishable API Keys**. There is one key.
3. Open it. Under **Sales Channels** it must list exactly **one** channel, **Default Sales Channel**. A key with two channels makes the shop's stock counts fail with a 400 (MEDUSA_SKILL §6).
4. Copy its token (`pk_…`). This one is not secret: it is built into the shop's public code.

**Check:** you can log in to the admin, and **Products** shows the demo products (T-shirt, sweatshirt, …).

**Reply with:**
- "Step 3 done";
- the `pk_…` token. With it I check from here that the key sees the products.

---

## Step 4: Worker `pos-worker` (about 10 minutes)

### A. Create the app
1. **Create** → **Application** → name `pos-worker` → **Create**.
2. **General:**
   - Provider **GitHub**, Repository `medusa-platform`, Branch `main`;
   - **Build Path `/`**, Trigger **On Push**.
3. **Build** tab → **Builder: Dockerfile:**
   - Docker File `pos/backend/Dockerfile`
   - Docker Context Path `.` (the repo root)
4. **Watch Paths:** `pos/backend/**`, `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`. Never leave this box empty: an empty box redeploys the worker on every push (F-019).

### B. Environment
1. Copy **all** of `pos-backend`'s Environment Variables, including any optional extras. The worker sends the emails and Telegram alerts and handles PayWay callbacks.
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
1. **Deploy**, only after `pos-backend` is healthy (the worker relies on its migrations).
2. **Logs** must show, with no errors:
   - `[entrypoint] Starting Medusa (worker mode: worker)`
   - Redis connected for `event-bus-redis`, `locking-redis` and `workflow-engine-redis`
   - `Server is ready on port: 9000`

**Reply with:** "Step 4 done", or the log lines around the first error.

---

## Step 5: Online shop `pos-storefront` (about 15 minutes)

### A. Create the app
1. **Create** → **Application** → name `pos-storefront` → **Create**.
2. **General:**
   - Provider **GitHub**, `medusa-platform`, `main`;
   - **Build Path `/`**, Trigger **On Push**.
3. **Build** tab → **Builder: Dockerfile:**
   - Docker File `pos/storefront/Dockerfile`
   - Docker Context Path `.` (the repo root)
4. **Watch Paths:** `pos/storefront/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`.

### B. Build arguments
These are built into the shop's code. Changing one later means **Redeploy**.
```
NEXT_PUBLIC_MEDUSA_BACKEND_URL=https://<api host>
NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=<pk_… from step 3.C>
NEXT_PUBLIC_BASE_URL=https://<shop host>
NEXT_PUBLIC_DEFAULT_REGION=kh
NEXT_PUBLIC_SHOP_NAME=
NEXT_PUBLIC_MANUAL_PAYMENT_LABEL=
NEXT_PUBLIC_CONTACT_URL=
NEXT_PUBLIC_STRIPE_KEY=
NEXT_PUBLIC_CAPTCHA_PROVIDER=
NEXT_PUBLIC_CAPTCHA_SITE_KEY=
S3_IMAGE_HOSTNAME=
S3_IMAGE_PATHNAME=/**
```
- `NEXT_PUBLIC_SHOP_NAME`: the name in the header, footer and page titles; empty = "Online Shop".
- `NEXT_PUBLIC_MANUAL_PAYMENT_LABEL`: how manual payment is named; default "Pay later (cash or bank transfer)".
- `NEXT_PUBLIC_CONTACT_URL`: Telegram, `mailto:` or page link shown in order help; unset = none.
- `NEXT_PUBLIC_CAPTCHA_*`: same provider as the backend's `CAPTCHA_PROVIDER`, or empty.

If you set up S3, put the **host part** of `S3_FILE_URL` in `S3_IMAGE_HOSTNAME`. A typo in any of these shows up later only as a 500 on every page (F-016), so check them twice.

### C. Variables (runtime)
```
NODE_ENV=production
PORT=8000
MEDUSA_BACKEND_URL=https://<api host>
REVALIDATE_SECRET=<D>
SHOPPER_IP_SECRET=<E>
ORDER_ACCESS_SECRET=<G>
CLIENT_IP_HEADER=
STOREFRONT_LOCALES=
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

**Check:** it redirects to `/kh` and shows the shop with the demo products.

**Reply with:** `<shop host>`, and "Step 5 done" or what you see instead.

---

## Step 6: Till app `pos-pos-app` (about 10 minutes)

### A. Create the app
1. **Create** → **Application** → name `pos-pos-app` → **Create**.
2. **General:**
   - Provider **GitHub**, `medusa-platform`, `main`;
   - **Build Path `/`**, Trigger **On Push**.
3. **Build** tab → **Builder: Dockerfile:**
   - Docker File `pos/pos-app/Dockerfile`
   - Docker Context Path `.` (the repo root)
4. **Watch Paths:** `pos/pos-app/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`.

### B. Environment
1. **Build arguments:** leave empty. The Dockerfile declares `NEXT_PUBLIC_MEDUSA_BACKEND_URL`, which is optional: the till's server uses the runtime `MEDUSA_BACKEND_URL` first (`src/lib/server/medusa.ts`). Values put only under Build arguments are empty in the running container.
2. **Variables:**
   ```
   NODE_ENV=production
   PORT=3000
   MEDUSA_BACKEND_URL=https://<api host>
   COOKIE_SECRET=<F>
   SHOPPER_IP_SECRET=<E>
   ```
   - `E` lets the backend count sign-in attempts per cashier's own IP. Without it every till shares one limit, and one person's wrong passwords can lock all tills out.
   - `F` seals the cashier's sign-in cookie. Changing it later signs every till out.
   - The app talks to the backend only from its own server, so the browser never sees the token.
3. **Save**.
4. After the deploy (6.D), check in `pos-pos-app` → **Terminal** that the till reaches the backend:
   ```bash
   node -e "fetch(process.env.MEDUSA_BACKEND_URL+'/health').then(r=>r.text()).then(t=>console.log('OK',t)).catch(e=>console.log('ERR',e.cause?.code||e.message))"
   ```
   It must print `OK OK`. `ERR ERR_INVALID_URL` means `MEDUSA_BACKEND_URL` is missing from the running container (the till then answers "fetch failed" at sign-in): put it under **Variables**, **Save**, **Redeploy**.

### C. Domain and Swarm settings
1. **Networking** tab → **Add domain**: `<till host>`, Path `/`, **Container Port `3000`**, HTTPS on, Let's Encrypt.
2. **Advanced service spec** → **Health check**, two boxes:
   - box 1: `CMD-SHELL`
   - box 2: `node -e "fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`

   Interval `30000000000`, Timeout `10000000000`, Start Period `60000000000`, Retries `3` → **Save**. `/api/health` needs no sign-in and doesn't call the backend, but answers 503 when `COOKIE_SECRET` or `MEDUSA_BACKEND_URL` is missing or invalid, so a bad deploy rolls back instead of staying "healthy" (F-163).
3. **Update config:** same as the backend (Start First, Rollback).

### D. Deploy and check
1. **Deploy** (about 5 minutes).
2. Open `https://<till host>/`.

**Check:**
- it redirects to `/login` and shows **POS counter** / "Sign in to open the till.";
- on the Dokploy server (SSH), this lists the backend, storefront and till app as `(healthy)` and the worker as `Up`:
  ```bash
  docker ps --filter name=pos- --format '{{.Names}} {{.Status}}'
  ```

**Reply with:** `<till host>`, the output of that `docker ps` line, and "Step 6 done".

---

## Step 7: Set up the shop and make a test sale (about 15 minutes)

### A. Stock at the shop
1. Admin `https://<api host>/app` → **Inventory**.
2. Search `SHIRT-L-BLACK` (Medusa T-Shirt, L / Black) and open it.
3. **Locations** section: if **Phnom Penh** isn't listed, add it with **Manage locations**.
4. Set Phnom Penh's **In stock** to **10** → **Save**.
5. **Settings** → **Locations & Shipping** → **Phnom Penh** → **Sales Channels**: **Default Sales Channel** must be listed. `seed.js` links it already.

**Check:** Phnom Penh shows 10 in stock for `SHIRT-L-BLACK`.

### B. Register and cashier (admin pages)
1. Admin → **Registers** (sidebar) → fill in **Name** `Front till`, **Code** `PP-1`, **Stock location** `Phnom Penh`, **Sales channel** `Default Sales Channel` → **Add register**. This also creates the hidden "In store (POS)" shipping option.
   **Check:** a toast says "Register Front till added" and the row shows **Active**.
2. Admin → **Cashiers** (sidebar) → fill in **Name** and **Email** (any email you can type at the till; no email is sent) → **Invite**.
   **Check:** a toast shows the invite code (`XXXXX-XXXXX`), and the cashier's row shows it too. The cashier needs it once, at first sign-in.

#### Alternative: the admin API with `curl`
Use this only if the admin pages aren't available. Run it in a terminal on your own computer, **before** you turn on 2FA for this admin; with 2FA, sign-in needs the extra code step.

1. Get an admin token. Replace the email and password; the token stays in your terminal only:
   ```bash
   API=https://<api host>
   TOKEN=$(curl -s -X POST $API/auth/user/emailpass -H 'content-type: application/json' \
     -d '{"email":"<your-email>","password":"<your password>"}' | sed -E 's/.*"token":"([^"]+)".*/\1/')
   AUTH="authorization: Bearer $TOKEN"
   echo ${#TOKEN}      # a number above 100 = OK; 0 or a short number = wrong email/password
   ```
2. Find the two IDs you need:
   ```bash
   curl -s -H "$AUTH" "$API/admin/stock-locations?fields=id,name"
   curl -s -H "$AUTH" "$API/admin/sales-channels?fields=id,name"
   ```
   - Note the `sloc_…` ID of **Phnom Penh**.
   - Note the `sc_…` ID of **Default Sales Channel**.
3. Create the register. This also creates the hidden "In store (POS)" shipping option:
   ```bash
   curl -s -X POST $API/admin/pos/registers -H "$AUTH" -H 'content-type: application/json' \
     -d '{"name":"Front till","code":"PP-1","stock_location_id":"<sloc_…>","sales_channel_id":"<sc_…>"}'
   ```
   **Check:** the answer starts with `{"register":` and includes `"name":"Front till"`.
4. Invite a cashier. Use any email you can type at the till; no email is sent:
   ```bash
   curl -s -X POST $API/admin/pos/cashiers -H "$AUTH" -H 'content-type: application/json' \
     -d '{"name":"Test Cashier","email":"<cashier email>"}'
   ```
   **Check:** the answer starts with `{"cashier":` and ends with `"invite_code":"XXXXX-XXXXX"`. Write the code down: the cashier needs it once, at first sign-in. `GET $API/admin/pos/cashiers` shows it again.

A `401` at any point means the token expired: run step 1 again.

### C. A sale at the till
1. Open `https://<till host>/login` → **First time? Set your password**.
2. Enter the cashier email from B.4, a password of at least 8 characters, twice, and the **invite code** from B.4 → **Set password and sign in**.
3. **Choose a register:** *Front till*.
4. **Opening cash:** `20` → **Open shift**.
5. Type or scan `SHIRT-L-BLACK` and press Enter. Make the quantity **2**.
6. **Payment method: Cash.** **Cash received:** e.g. the total rounded up → **Complete sale**.
7. On **Sale complete**, note the **order number**, then press **Print receipt** (printing to PDF is fine).
8. **Close shift.** **Cash counted** = 20 plus the sale's total → close.

   **Check:** **Shift closed** shows variance **0.00**.
9. Admin → **Shift report** in the sidebar (`/app/pos-shifts`).

   **Check:** the *Front till* shift shows expected = counted, variance 0.

**Reply with:**
- the **order number**;
- a screenshot of the Shift report row (or its numbers);
- anything that looked wrong, even small.

---

## Step 8: What I check from here
With your three hosts, the `pk_…` key and the order number, I check:

| Check | Pass |
|---|---|
| `https://<api host>/health` | 200 `OK` |
| `https://<api host>/app/` | 200 |
| `/store/products` with your key, T-shirt L / Black | `inventory_quantity` **8**: 10 minus the 2 sold at the till, so the till took stock from the shop's location only (plan §9.2 acceptance). The shop's count follows the sale about 2 seconds later (cache): ask again if it still shows 10 |
| `https://<shop host>/kh` and a product page | render |
| Shop checkout delivery options | "Phnom Penh Delivery" shown, "In store (POS)" **not** shown |
| `https://<till host>/login` | 200 |
| `https://<till host>/` with no session | redirects to `/login` |
| `https://<till host>/api/health` | 200 `{"status":"ok"}` (503 names the missing setting) |
| `https://<till host>/manifest.webmanifest` | 200 |
| CORS | API accepts the shop and till origins, refuses a foreign one |

---

## Step 9: Each app redeployed alone (independence, about 20 minutes)
For each app below:
1. Open the app → click **Deploy** and wait until it's done.
2. Open the **Deployments** tab of the **other three** apps. None may show a new entry.
3. Check that the shop, the till's `/login` and `https://<api host>/health` still answer.

Order:
1. `pos-storefront`
2. `pos-pos-app`
3. `pos-worker`
4. `pos-backend`

**Reply with** one line per app, e.g. "storefront alone: others unchanged, all OK".

**Auto-deploy:** the next merge that touches POS's watched files (e.g. a root `pnpm-workspace.yaml` change) must start the POS deployments by itself. That proves staging follows the repo.

The automatic **rollback** (a failing health check rolls back to the old container) was proven once for the whole repo in P0-19. The POS apps use the same Swarm settings, so it isn't repeated here.

**Alerts (pre-deploy audit E-A3).** Dokploy can message you when something goes wrong, so you hear about it before a customer does. Menu and event names checked against the Dokploy **v0.32.0** source (`handle-notifications.tsx`).

1. Dokploy → **Settings → Notifications** → add a **Telegram** notification. Use the staff group: bot token and chat ID as in `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`, or a separate alerts bot. How to create the bot and find the chat ID: *Telegram bot and chat ID, step by step* below. (Slack, Discord, email, Gotify, ntfy and Lark also work.)
2. Turn on **Build failed**, **App deployed**, **Database backup**, **Dokploy restarted** (and **Volume backup** if you use volume backups).
3. **Check:** the next deploy posts a message to the group, and so does the next database backup (02:00 Cambodia).
4. **App down:** Dokploy has no "app is down" notification. A health check that fails during a deploy rolls back (`FailureAction: rollback`), but a container that dies later only restarts. For an alert, an outside uptime check must call `https://<api host>/health` and the shop every 1–5 minutes. That is a new service: the owner decides and it is recorded in `docs/TASKS.md` (pre-deploy audit E-A3).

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

After this I tick the last two items of P2-14 in `docs/TASKS.md` and close Phase 2.

---

## Step 10: If something fails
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
| Till sign-in: "fetch failed" | `MEDUSA_BACKEND_URL` not in the till's runtime **Variables** | step 6.B.4 |
| Till: "Not enough stock at Phnom Penh" | step 7.A not done | give Phnom Penh stock |
| Till: "This register has no stock location" | register created without `stock_location_id` | step 7.B.3 |
| `curl` answers `401` | admin token missing or expired | step 7.B.1 again |
| Cashier's reset email never arrives, or the admin's **Reset link** answers "Set POS_APP_URL (or POS_CORS)" | neither `POS_APP_URL` nor `POS_CORS` is set, or only the backend has it: the worker sends the email | step 2.B; set it on the backend **and** the worker, redeploy both (F-255) |
| Shop checkout offers only "Pay later" although PayWay is set | the Cambodia region does not list ABA PayWay | the region step after 2.B (F-255) |
| Till sign-in: "This cashier account isn't active" | the admin deactivated the cashier (**Cashiers** page, **Activate**) | turn the cashier back on; any other wrong login says "Wrong email or password" (F-256) |
| Till sign-in: "Enter the invited email…" | the email isn't invited, or the password is shorter than 8 characters | step 7.B.4, or a longer password |
| Till sign-in: "This invite code isn't right…" | the code doesn't belong to this cashier's invitation | read it again with `GET $API/admin/pos/cashiers` |

---

## Backups and restore (TASKS P1-09)

Backups hold customer names, phones, addresses and orders: treat the bucket and its key like a password. The full background (why each setting, the RustFS and Dokploy issues found on the Ecommerce staging) is in `../ecommerce/DOKPLOY_STAGING.md` §7; the steps below are complete for this project.

### A. Storage: a private bucket and its own key
1. **Bucket:** in your S3 storage (RustFS), a bucket for this shop's backups only, e.g. `pos-backups`. **Private**: no public-read policy. Never the shop's image bucket.
2. **Key** that reaches only that bucket: `s3:ListBucket` on `arn:aws:s3:::<bucket>`; `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:AbortMultipartUpload` on `arn:aws:s3:::<bucket>/*`.
3. Dokploy → **Settings → S3 Destinations → Add destination** (e.g. `pos-backups-s3`): Provider **Any other S3 compatible provider**, the key, **Bucket** `<bucket>`, **Region** `us-east-1`, **Endpoint** the storage's S3 API address, **Additional Flags** `--streaming-upload-cutoff=200M` (needed for RustFS before 1.0.0). **Test** must succeed; it only lists the bucket, so do the manual run in B.

### B. The backup
1. **pos-postgres** → **Backups** → **Add backup**: the destination from A; **Database** `pos` (the Database Name, not the service name); Schedule `0 19 * * *` (02:00 Cambodia); Prefix Destination `pos-staging` (no leading `/`); Keep the latest `14`; Enabled on.
2. Files land in `<bucket>/<postgres service name>/<prefix>/<UTC time>.sql.gz`: a gzipped `pg_dump -Fc`, restored with `pg_restore`.
3. **Manual run** (▶ on the backup row), then on the server:
   ```bash
   f=$(ls -t /etc/dokploy/logs/backup-*/*.log | head -1); grep -v -i "secret\|access-key" "$f" | tail -8
   ```
   **Check:** it ends with `✅ Backup uploaded to S3 successfully`, and the file is in the bucket. Never paste an unfiltered backup log: Dokploy before v0.29.9 prints the S3 keys in its own log.

### C. Restore test (before real orders)
Restores into a **throwaway** database; the live one is not touched.
1. **Create → Database → PostgreSQL**: name `pos-restore-test`, Database Name `pos`, the same Postgres image as `pos-postgres` → **Create** → **Deploy**. `docker service ls | grep -i restore` must show `1/1`.
2. Open **`pos-restore-test`** (check the name at the top: never the live service) → **Backups → Restore Backup**: the destination, the newest file (type `<postgres service name>/` in the search box), Database Name `pos` → **Restore**. **Check:** `Restore completed successfully!`.
3. On the server:
   ```bash
   c=$(docker ps --format '{{.Names}}' | grep restoretest | head -1); docker exec "$c" sh -c 'psql -U "$POSTGRES_USER" -d pos -c "select count(*) as orders, max(display_id) as last_order from \"order\";"'
   ```
   **Check:** `last_order` equals the newest order in the admin at the backup time.
4. **Delete** `pos-restore-test` (it holds customer data).

**Reply with:** "backup and restore OK" and the `last_order` number.

### D. Real disaster recovery
Only when the live data is lost or broken: **pos-postgres → Backups → Restore Backup** replaces the live database with the chosen file.
1. **Stop** `pos-backend` and `pos-worker`. 2. Note what is lost (everything after the backup time). 3. Restore. 4. **Deploy** the backend, then the worker. 5. Check `/health` and the latest order in the admin.

Practice it on staging first, never first on production.

---

## Production

Production is a **separate Dokploy project `pos`**, built with the steps of this runbook using production values, from Branch **`release/pos`** (only you move it; `README.md` → *Shared core and release branches*). This section adds only what staging doesn't need; the Ecommerce runbook §11 is the worked example.

### 1. Before you start
- [ ] Dokploy v0.29.9 or newer (**Settings → Web Server → Update**), then rotate the backup key once.
- [ ] Server hardened (plan §8.1): SSH-key login only, no root password login, no public Postgres port, OS updates applied.
- [ ] The commit to release is green in CI and passed this runbook's checks on staging.
- [ ] Release order (plan §8.2, D15): Ecommerce, then POS, then the other four, each after 24 hours of a clean run of the one before.

### 2. Values to collect (fresh; never copy a staging value)
- [ ] **Domains** for the backend, `pos-storefront`, `pos-pos-app`, with DNS at the Dokploy server.
- [ ] **Secrets**, each `openssl rand -hex 32`: `JWT_SECRET`, `COOKIE_SECRET`, `AUTH_MFA_ENCRYPTION_KEY`, `REVALIDATE_SECRET`, `SHOPPER_IP_SECRET`, `ORDER_ACCESS_SECRET`, the till app's own `COOKIE_SECRET`. Shared values (`SHOPPER_IP_SECRET`, `REVALIDATE_SECRET`, `ORDER_ACCESS_SECRET`) match on every app that uses them.
- [ ] **Live ABA PayWay** (if used): `PAYWAY_MERCHANT_ID`, `PAYWAY_API_KEY`, the live `PAYWAY_RSA_PUBLIC_KEY`, `PAYWAY_API_URL=https://checkout.payway.com.kh`, `PAYWAY_RETURN_URL` on the production API host; ABA has whitelisted the production hosts and the server IP.
- [ ] **Storage:** a production image bucket and key, and a separate private backup bucket and key (Backups A).
- [ ] **Services:** Resend, Telegram (staff and customer bots), CAPTCHA keys for the shop host. Each with its own production key or bot.

### 3. Deploy
1. Build the project with this runbook's steps, **Replicas = 1** on the backend and worker (plan R-h; the sign-in limits are in memory, F-203; the sale and shift locks are in Redis only when `REDIS_URL` is set, in the process otherwise, F-159), Branch `release/pos` on every app.
2. Set up the backup (Backups A–B, Prefix `pos`) and do the restore test (C) **before** taking real orders.
3. Check: `scripts/test/deploy-check.sh https://<api host> https://<shop host> <pk_…>` passes; at checkout press **Cancel** on the PayWay page (pay for real only on purpose, then refund it).
4. Record the date, commit and ✅ in `docs/TASKS.md`.

### 4. Every later release (plan §8.2)
1. Staging first, with its checks. 2. **Back up production** (▶ on the backup row). 3. Move `release/pos` (from your own terminal):
   ```bash
   git fetch origin && git push origin origin/main:refs/heads/release/pos
   ```
4. Check `/health` and the shop.

**Rollback:** move `release/pos` back to the previous release (`README.md` → *Rollback*), plus `medusa db:rollback` of the migrated modules or a restore of the backup taken in step 2.
