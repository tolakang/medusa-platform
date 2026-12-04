# Runbook: `wholesale-staging` on Dokploy (TASKS P4-11)

A click-by-click setup of the Wholesale category on a Dokploy **staging** project, written like the POS and Booking runbooks (`../pos/DOKPLOY_STAGING.md`, `../booking-services/DOKPLOY_STAGING.md`). You don't need any other runbook. Do the steps **in order**. Each step ends with **Check** (what you should see) and **Reply with** (what to send so I can verify from here). Field names are Dokploy's own, verified on the Ecommerce, POS and Booking staging (findings F-011, F-012, F-016, F-017, F-019, F-020, F-021).

Companies buy your products in bulk (B2B) behind a sign-in: quick order by SKU or CSV, quotes, approvals, invoices and company users (plan §9.4). The backend and shop come from Medusa's `b2b-starter`, so the setup differs from the other shops:
- **Email is for password resets only** (TASKS F-120): no order emails. **No CAPTCHA, Telegram or Google** in this backend. Optional extras: Resend, ABA PayWay and S3. Sign-in is protected by the per-IP limits and the lockout.

## Fast path

Already did another staging? The short version, each line a step below:
1. 2 hostnames (A records) and 4 secrets (Step 0); your shop's name.
2. Project `wholesale-staging`, `wholesale-postgres` (database `wholesale`), `wholesale-redis` (Step 1).
3. `wholesale-backend`: Docker File `wholesale/backend/Dockerfile`, Context Path `.`, Watch Paths `wholesale/backend/**`, `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`; env block; port 9000; health check (Step 2).
4. Admin user, a Cambodia region, `seed-b2b.js` (prints the `pk_…`), copy the `pk_…` (Step 3).
5. `wholesale-worker`: the backend's env with the three worker lines (Step 4).
6. `wholesale-storefront`: build args with the `pk_…`, runtime env, port 8000 (Step 5).
7. A company signs up, is approved, orders, gets an invoice (Step 6); what I check (Step 7); independence and alerts (Step 8).

**Never paste secret values** in chat: keys, passwords, connection URLs, tokens.

When you're done you have one Dokploy project, `wholesale-staging`, with **5 services**:

| Service | What it is | Domain → container port | Step |
|---|---|---|---|
| `wholesale-postgres` | database `wholesale` | none | 1 |
| `wholesale-redis` | cache, events, locks | none | 1 |
| `wholesale-backend` | Medusa server + admin | `<api host>` → 9000 | 2–3 |
| `wholesale-worker` | Medusa worker (same image): invoices and background jobs | none | 4 |
| `wholesale-storefront` | the B2B buyer shop (sign-in required) | `<shop host>` → 8000 | 5 |

> **Shared core (plan §4–§5):** Wholesale is in the root pnpm workspace (SC-1): every app builds with Docker Context Path `.` (the repo root) and also watches the root `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`. Production deploys from `release/wholesale`, which only you move. Details: `README.md` → *Shared core and release branches*.

---

## Step 0: Decide and prepare (about 5 minutes)

### A. Hostnames
1. Pick 2 hostnames, for example:
   - `<api host>` = e.g. `wholesale-api.<your-domain>`: backend and admin
   - `<shop host>` = e.g. `wholesale.<your-domain>`: the shop
2. At your DNS provider, create an **A record** for each one, pointing to the Dokploy server's IP: the same IP as the other staging projects.
3. **No DNS?** Use Dokploy's **Generated** domains instead. They are HTTP only, so write `http://` instead of `https://` everywhere below.

### B. Secrets
On your own computer, run this **4 times**:
```bash
openssl rand -hex 32
```
Save each result in your password manager under these names:

| Name | Used as | On |
|---|---|---|
| A | `JWT_SECRET` | backend, worker |
| B | `COOKIE_SECRET` | backend, worker |
| E | `SHOPPER_IP_SECRET` | backend, worker, storefront |
| F | `ORDER_ACCESS_SECRET` | backend, worker, storefront |

### C. Optional extras (recommended: later)
- S3 images, Resend (password reset emails) and ABA PayWay (D9: for prepaid companies; net-terms companies use the manual payment) can be added after the core passes. Without S3, images stay on the container's disk (lost on redeploy); without Resend, the reset link is only in the worker's log.
- This backend has **no** CAPTCHA, Telegram or Google settings: don't add them, they do nothing here.

### D. Shop name
The name shown in the shop's header, footer and page titles. It goes into `NEXT_PUBLIC_SHOP_NAME` in Step 5.

**Reply with:** the hostnames (or "generated domains").

---

## Step 1: Project and databases (about 5 minutes)

### A. Project
1. Dokploy → **Projects** → **Create Project**.
2. Name: `wholesale-staging` → **Create**.

### B. Postgres
1. Open `wholesale-staging` → **Create Service** → **Database** → **Postgres**.
2. Name: `wholesale-postgres`. **Database Name:** `wholesale`. Keep the user and password Dokploy suggests.
3. **Create**, then **Deploy**.
4. **General** tab → copy the **Internal Connection URL** (it starts with `postgresql://`) into your password manager as **DB URL**.
5. Leave **External Credentials** **off**. Turning it on opens port 5432 to the internet.

### C. Redis
1. **Create Service** → **Database** → **Redis**.
2. Name: `wholesale-redis` → **Create** → **Deploy**.
3. **General** tab → copy the **Internal Connection URL** (it starts with `redis://`) into your password manager as **REDIS URL**.

**Check:** both services show as running (green).

**Reply with:** "Step 1 done".

---

## Step 2: Backend server `wholesale-backend` (about 20 minutes, mostly build time)

### A. Create the app and connect the code
1. In `wholesale-staging`: **Create Service** → **Application** → name `wholesale-backend` → **Create**.
2. **General** → **Provider: GitHub**: Repository `medusa-platform`, Branch `main`, **Build Path** `/`, Trigger Type **On Push** → **Save**.
3. **Build Type: Dockerfile**: Docker File `wholesale/backend/Dockerfile`, Docker Context Path `.` (the repo root) → **Save**.
4. **Watch Paths**, one per line: `wholesale/backend/**`, `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` → **Save**. Never leave this box empty: an empty box redeploys the app on every push (F-019).

### B. Environment variables
1. **Environment** tab → **Environment Variables** box. Paste this, then replace every `<…>`:
   ```
   NODE_ENV=production
   PORT=9000
   DATABASE_URL=<DB URL from step 1.B>
   DATABASE_SSL=false
   REDIS_URL=<REDIS URL from step 1.C>
   MEDUSA_FF_CACHING=true
   JWT_SECRET=<A>
   COOKIE_SECRET=<B>
   STORE_CORS=https://<shop host>
   ADMIN_CORS=https://<api host>
   AUTH_CORS=https://<api host>,https://<shop host>
   MEDUSA_BACKEND_URL=
   DISABLE_MEDUSA_ADMIN=false
   MEDUSA_WORKER_MODE=server
   RUN_MIGRATIONS=true
   STOREFRONT_URL=https://<shop host>
   SHOPPER_IP_SECRET=<E>
   ORDER_ACCESS_SECRET=<F>
   CLIENT_IP_HEADER=
   WHOLESALE_REQUIRE_APPROVAL=true
   WHOLESALE_REQUIRE_LOGIN=true
   INVOICE_SELLER_NAME=<your company's name>
   INVOICE_SELLER_ADDRESS=<address>
   INVOICE_SELLER_TAX_ID=<VAT TIN, or empty>
   INVOICE_SELLER_EMAIL=<email>
   INVOICE_SELLER_PHONE=<phone>
   INVOICE_PAYMENT_NOTE=<e.g. bank details for net-terms invoices>
   # Password reset emails (F-120); empty RESEND_API_KEY = the link only goes to the worker's log
   RESEND_API_KEY=
   RESEND_FROM=My Shop <orders@<verified domain>>
   RESEND_FROM_ACCOUNT=My Shop <verify@<verified domain>>   # empty = RESEND_FROM
   ```
   - `WHOLESALE_REQUIRE_APPROVAL=true`: a company that signs up waits until you approve it (P4-07).
   - `WHOLESALE_REQUIRE_LOGIN=true`: only a signed-in buyer reads products and prices (F-068); keep it equal to the shop's `NEXT_PUBLIC_REQUIRE_LOGIN`.
   - The `INVOICE_*` lines are printed on every invoice, in English and Khmer (D10).
   - `RESEND_*`: a sender on a domain verified in Resend, a separate key from the other shops; `STOREFRONT_URL` is where the reset link points.
2. **Check two lines before saving:** `DATABASE_URL` starts with `postgres`; `REDIS_URL` starts with `redis`. Swapping them was the main mistake on the Ecommerce staging (F-012).
3. Generated domains: use `http://` in every URL.
4. Leave **Build Time Arguments** empty → **Save**.

### C. Domain and Swarm settings
1. **Domains** tab → **Add Domain**: Host `<api host>`, Path `/`, **Container Port `9000`**, HTTPS on, Certificate **Let's Encrypt** → **Create**.
2. **Advanced** → **Cluster Settings** → **Swarm Settings**:
   - **Health Check**, **Test Commands** in exactly **two boxes**: box 1 `CMD-SHELL`, box 2 `node -e "fetch('http://localhost:9000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`. Interval `30000000000`, Timeout `10000000000`, Start Period `120000000000`, Retries `3` → **Save Health Check**. One box, or `CMD` instead of `CMD-SHELL`, leaves the app stuck in "Starting" (F-021).
   - **Update Config:** Parallelism `1`, Delay `10000000000`, Failure Action **Rollback**, Monitor `10000000000`, Max Failure Ratio `0`, Order **Start First** → **Save Update Config**. The two dropdowns show "Select…" again after saving: a display quirk, the values are stored (F-020).
   - **Replicas:** `1` (the sign-in limits are counted in memory, F-117).

   After the next deploy, confirm on the server that the update settings were stored:
   ```bash
   docker service inspect $(docker service ls --format '{{.Name}}' | grep wholesale-backend) --format '{{json .Spec.UpdateConfig}}'
   ```
   It must include `"FailureAction":"rollback"` and `"Order":"start-first"`. If not, pick both dropdowns again, **Save Update Config** (not **Clear**), and redeploy. The same check works for every app.

### D. Deploy and check
1. **Deploy**. The first build takes about 5–10 minutes.
2. **Logs** tab: near the end you see the migrations finish, then `Server is ready on port: 9000`.
3. Open `https://<api host>/health`.

**Check:** the page shows **OK**.

**Reply with:** `<api host>`, what `/health` showed, and if the deploy failed, the ~20 log lines around the first error (logs never print the secrets).

---

## Step 3: Admin user, staging data and publishable key (about 10 minutes)

### A. First admin user
1. `wholesale-backend` → **Terminal** tab. It opens a shell in the running container.
2. Run this, with your own email and a strong password:
   ```bash
   docker-entrypoint.sh medusa user -e <your-email> -p '<a strong password>'
   ```
3. **Check:** it prints that the user was created.

This email becomes the admin login. Use a different one for a shop account later (Step 6): an admin login blocks a shop account with the same email.

### B. Region, sales channel and publishable key
This backend has no Cambodia seed, so the region is made by hand:
1. Open `https://<api host>/app` and log in.
2. **Settings → Store**: default currency **USD** (add KHR too).
3. **Settings → Regions** → **Create**: name `Cambodia`, currency **USD**, country **Cambodia**, payment provider **manual** (`pp_system_default`), plus **payway** if you set PayWay → **Save**.
4. **Settings → Locations & Shipping**: a location (e.g. Phnom Penh Warehouse) with one shipping option for Cambodia.
5. Add a few products with USD prices (or skip if they exist).
6. Back in the **Terminal**:
   ```bash
   docker-entrypoint.sh medusa exec ./src/scripts/seed-b2b.js
   ```
   It creates the **Wholesale** sales channel and its **publishable key** (printed in the log), puts the products in it and rebuilds the search index (F-102). Safe to re-run; run it again after adding products to the Wholesale channel, or the shop lists none.
7. Copy the `pk_…` from its output (or **Settings → Publishable API Keys** → the one linked to **Wholesale**).
8. **Price tiers (optional):** **Customers → Customer groups** and **Pricing → Price lists**; each company is added to its group later.

**Check:** the sidebar shows **Companies**, **Quotes** and **Approvals**; the key lists exactly one sales channel, **Wholesale**.

**Reply with:** "Step 3 done" and the `pk_…` token. With it I check from here that the key sees the products.

---

## Step 4: Worker `wholesale-worker` (about 10 minutes)

### A. Create the app
1. In `wholesale-staging`: **Create Service** → **Application** → name `wholesale-worker` → **Create**.
2. **General** → **Provider: GitHub**: Repository `medusa-platform`, Branch `main`, **Build Path** `/`, Trigger Type **On Push** → **Save**.
3. **Build Type: Dockerfile**: Docker File `wholesale/backend/Dockerfile`, Docker Context Path `.` (the repo root) → **Save**.
4. **Watch Paths**, one per line: `wholesale/backend/**`, `packages/medusa-core/**`, `packages/kh-locations/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` → **Save**. Never leave this box empty: an empty box redeploys the app on every push (F-019).

### B. Environment
1. Copy **all** of `wholesale-backend`'s Environment Variables, including any optional extras. The worker runs the background jobs (invoices on new orders, clean-ups).
2. Change exactly these three lines:
   ```
   MEDUSA_WORKER_MODE=worker
   DISABLE_MEDUSA_ADMIN=true
   RUN_MIGRATIONS=false
   ```
3. **Save**.

### C. Swarm settings
1. **No domain**, and **no health check**: the worker isn't reachable from outside.
2. **Update Config:** same as the backend, but Order **Stop First**, so there are never two workers at once → **Save Update Config**. **Replicas** `1`.

### D. Deploy and check
1. **Deploy**, only after `wholesale-backend` is healthy (the worker relies on its migrations).
2. **Logs** must show, with no errors: `[entrypoint] Starting Medusa (worker mode: worker)`, Redis connected, then `Server is ready on port: 9000`.

**Reply with:** "Step 4 done", or the log lines around the first error.

---

## Step 5: Shop `wholesale-storefront` (about 15 minutes)

### A. Create the app
1. In `wholesale-staging`: **Create Service** → **Application** → name `wholesale-storefront` → **Create**.
2. **General** → **Provider: GitHub**: Repository `medusa-platform`, Branch `main`, **Build Path** `/`, Trigger Type **On Push** → **Save**.
3. **Build Type: Dockerfile**: Docker File `wholesale/storefront/Dockerfile`, Docker Context Path `.` (the repo root) → **Save**.
4. **Watch Paths**, one per line: `wholesale/storefront/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` → **Save**. Never leave this box empty: an empty box redeploys the app on every push (F-019).

### B. Build Time Arguments
These are built into the shop's code. Changing one later means **Rebuild**.
```
NEXT_PUBLIC_MEDUSA_BACKEND_URL=https://<api host>
NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=<pk_… from step 3.B>
NEXT_PUBLIC_BASE_URL=https://<shop host>
NEXT_PUBLIC_DEFAULT_REGION=kh
NEXT_PUBLIC_SHOP_NAME=<your shop's name>
NEXT_PUBLIC_STRIPE_KEY=
NEXT_PUBLIC_REQUIRE_LOGIN=true    # same as the backend's WHOLESALE_REQUIRE_LOGIN
S3_IMAGE_HOSTNAME=                # host part of the backend's S3_FILE_URL, or empty
S3_IMAGE_PATHNAME=/**
```
`kh` is the Cambodia region you created (its country code).
A typo in any of these shows up later only as a 500 on every page (F-016), so check them twice.

### C. Environment Variables (runtime)
```
NODE_ENV=production
PORT=8000
MEDUSA_BACKEND_URL=https://<api host>
SHOPPER_IP_SECRET=<E>
ORDER_ACCESS_SECRET=<F>
CLIENT_IP_HEADER=                 # only behind another proxy (Cloudflare: cf-connecting-ip)
```
→ **Save**.
- `SHOPPER_IP_SECRET` and `ORDER_ACCESS_SECRET`: the backend's values (sign-in limits per buyer IP; a buyer opening their own order).

### D. Domain and Swarm settings
1. **Domains** → **Add Domain**: `<shop host>`, Path `/`, **Container Port `8000`**, HTTPS on, Let's Encrypt.
2. **Advanced** → **Cluster Settings** → **Swarm Settings**:
   - **Health Check**, **Test Commands** in exactly **two boxes**: box 1 `CMD-SHELL`, box 2 `node -e "fetch('http://localhost:8000/favicon.ico').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`. Interval `30000000000`, Timeout `10000000000`, Start Period `60000000000`, Retries `3` → **Save Health Check**. One box, or `CMD` instead of `CMD-SHELL`, leaves the app stuck in "Starting" (F-021).
   - **Update Config:** Parallelism `1`, Delay `10000000000`, Failure Action **Rollback**, Monitor `10000000000`, Max Failure Ratio `0`, Order **Start First** → **Save Update Config**. The two dropdowns show "Select…" again after saving: a display quirk, the values are stored (F-020).
   - **Replicas:** `1` (the sign-in limits are counted in memory, F-117).

### E. Deploy and check
1. **Deploy** (about 5 minutes).
2. Open `https://<shop host>/`.

**Check:** it shows the sign-in page with your shop name; products are visible only after signing in. The footer shows your shop name; no "Medusa", GitHub or "Powered by". On the server, `docker ps --filter name=wholesale- --format '{{.Names}} {{.Status}}'` shows backend and storefront `(healthy)`, worker `Up`.

**Reply with:** `<shop host>`, and "Step 5 done" or what you see instead.

---

## Step 6: A company signs up, orders, gets an invoice (about 25 minutes)

### A. A company signs up
1. Shop → **Sign up**: a company name, your name, an email (not the admin email), a password.
2. Sign in: the shop says the company waits for approval and you can't order.
3. Admin → **Companies** → the company → set it to **approved**. Optionally add it to a customer group with a price list.

### B. An order
1. Shop, signed in: add products (or **Quick order** by SKU), **Checkout** → address → delivery → pay with the manual payment (net terms), or **ABA PayWay** sandbox **Mastercard 5156 8399 3770 6777**, exp **01/30**, CVV **993**.
2. Note the **order number**.

**Check:**
- Account → **Orders** → the order → **Invoice**: a PDF with your `INVOICE_*` details, in English and Khmer.
- **Reorder** puts the same items back in the cart.

### B2. Forgot password
1. Sign out → **Forgot password?** → the buyer's email → **Send link**.
2. **With Resend:** open the link in the email; **without:** `wholesale-worker` → **Logs** → search `auth-password-reset` → copy the `url` value and open it.
3. Choose a new password → **Save new password** → sign in with it. The same link a second time says it is invalid.
4. Admin → **Customers** → the buyer → **Sign-in** card → **Send password reset**: a second email (or log line) arrives.

### C. Quote and approval (optional)
1. Shop: **Request a quote** from the cart → admin **Quotes**: send a price → shop: accept → pay.
2. Company settings: add a second user with a spending limit; an order above it waits in admin **Approvals**.

**Reply with:** the order number, and "sign-up, approval, order, invoice, reset OK" or what went wrong at which step.

---

## Step 7: What I check from here
With your hosts, the `pk_…` key and the order number, I check:

| Check | Pass |
|---|---|
| `https://<api host>/health` | 200 `OK` |
| `https://<api host>/app/` | 200 |
| `/store/products` with your key, no sign-in | refused (`WHOLESALE_REQUIRE_LOGIN=true`) |
| `https://<shop host>/` | renders the sign-in page |
| CORS | the API accepts the shop's origin, refuses a foreign one |
| `https://<shop host>/` headers | `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, no `x-powered-by` (P1-30) |
| `/admin/customers/x/account` without sign-in | 401 (the customer tools are live, P1-26) |

---

## Step 8: Independence, alerts and your admin checks

### A. Each app redeployed alone (about 15 minutes)
For each app below: open it → **Deploy** → wait until done → open the **Deployments** tab of the **other** apps: none may show a new entry. Check that the shop and `https://<api host>/health` still answer.

Order: `wholesale-storefront`, `wholesale-worker`, `wholesale-backend`.

**Reply with** one line per app, e.g. "storefront alone: others unchanged, all OK".

The automatic **rollback** was proven once for the whole repo in P0-19. These apps use the same Swarm settings, so it isn't repeated here.

### B. Customer tools in the admin (P1-23 to P1-26)
1. **Customers** → your test customer: the **Sign-in** card shows "Email and password", and the **Access** card shows **Block**.
2. **Block** the test customer → sign in as them in the shop: refused. **Unblock**.
3. **Delete guard:** the customer from Step 6 has an order: **Delete** must refuse with "…Block them instead." A customer without orders can be deleted.
4. **Lockout:** 10 wrong passwords for one email in the shop → the 11th answers "Too many…" for 15 minutes.

### C. Alerts (pre-deploy audit E-A3)
Dokploy's notifications (**Settings → Notifications**: App Build Error, App Deploy, Database Backup, Dokploy Restart) cover every project on the server. They are on since 2026-11-14 (Ecommerce runbook §9.5), so there's nothing to add. The first deploy of this project posts to the group: that's the check. "App down" needs an outside uptime check on `https://<api host>/health` and the shop (Ecommerce runbook §9.5 point 4).

After this the results go into `docs/TASKS.md` → P4-11.

---

## Step 9: If something fails
1. Send the deployment's **log lines around the error**: the app → **Deployments** → the failed one → **View**.
2. Don't retry with changed settings first (`docs/DEV_FLOW.md` §6). We find the cause together.

| Symptom | Likely cause | Fix |
|---|---|---|
| Bad Gateway on the API; `Knex: Timeout acquiring a connection` | `DATABASE_URL` and `REDIS_URL` swapped or wrong (F-012) | fix step 2.B, redeploy |
| Every shop page 500 | typo in a storefront **build-time** argument (F-016) | fix step 5.B, **Rebuild** |
| App stuck in "Starting" / never healthy | health check in one box, or `CMD` instead of `CMD-SHELL` (F-021) | redo the two boxes |
| An app redeploys on every push | its Watch Paths box is empty (F-019) | the app's step A.4 |
| A push doesn't redeploy anything | the push touched no watched path, or the GitHub App delivery failed | the app's **Deployments** tab; GitHub → Settings → Applications → the Dokploy app → **Advanced → Recent Deliveries** |
| Shop lists no products after sign-in | products not in the **Wholesale** channel, or the index is old (F-102) | re-run `seed-b2b.js` |
| Company can't order | not approved yet (`WHOLESALE_REQUIRE_APPROVAL`) | admin **Companies** |
| Shop shows products to guests, or refuses everyone | `WHOLESALE_REQUIRE_LOGIN` and `NEXT_PUBLIC_REQUIRE_LOGIN` differ | make them equal, Rebuild the shop |
| Forgot password: no email arrives | no `RESEND_API_KEY` on the worker: the link is in the **worker's** log (search `auth-password-reset`) | add Resend on backend and worker, or copy the `url` from the log |
