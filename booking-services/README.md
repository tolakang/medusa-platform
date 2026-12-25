# Booking Services — `booking-services/`

> **Appointments, classes, tickets, rentals.** Phase 3 code done (P3-01 to P3-17); the exit checklist (P3-18, with a staging run) waits for the owner. Scope: [BUILD_PLAN.md §9.3](../BUILD_PLAN.md).
>
> `backend/` and `storefront/` are a **full copy of `ecommerce/`** (owner, 2026-11-04; TASKS F-044), on Medusa **2.23.1** like every app. They build and run as a working Cambodia shop (PayWay, Telegram, email, contact rules). Booking features are added from P3-01 on. Local stack: `docker-compose.local.yml` (same host ports as the other categories, so run one stack at a time).

**Staging:** step-by-step setup from zero on `medusa-platform`, with a *Fast path* at the top: [`DOKPLOY_STAGING.md`](./DOKPLOY_STAGING.md) (TASKS P3-18). The staging runbook names the services `booking-*` (`booking-backend`, `booking-worker`, …) in a project `booking-staging`; the table below uses `booking-services-*`. Either works: the names are only labels in Dokploy.

This folder is **one complete category**. Copy the whole folder's setup into one Dokploy project and every piece deploys on its own.

```
booking-services/
├── README.md                <- this guide
├── backend/                 Medusa server + worker
│   ├── Dockerfile
│   ├── docker-entrypoint.sh
│   └── .env.example
├── storefront/              customer storefront
│   ├── Dockerfile
│   └── .env.example
└── provider-portal/         staff and partners (TASKS P3-32)
    ├── Dockerfile
    └── .env.example
```

## Dokploy project: `booking-services`

| Service | Type | Build Path | Port → example domain | Env source |
|---|---|---|---|---|
| `booking-services-postgres` | Dokploy **PostgreSQL** | — | — | database `booking_services` |
| `booking-services-redis` | Dokploy **Redis** | — | — | — |
| `booking-services-backend` | Application (Dockerfile) | `/booking-services/backend` | 9000 → `api.example.com` | `backend/.env.example`, `MEDUSA_WORKER_MODE=server`, `ORDER_ACCESS_SECRET` (= the storefront's) |
| `booking-services-worker` | Application (Dockerfile) | `/booking-services/backend` | none | same env + worker overrides |
| `booking-services-storefront` | Application (Dockerfile) | `/booking-services/storefront` | 8000 → `shop.example.com` | `storefront/.env.example` (build args + runtime); runtime `ORDER_ACCESS_SECRET` (`openssl rand -hex 32`, same value as the backend: guest order details, `packages/medusa-core/src/api/order-access.ts`) |
| `booking-services-provider-portal` | Application (Dockerfile) | `/booking-services/provider-portal` | 3000 → `providers.example.com` | `provider-portal/.env.example`; the backend's `PROVIDER_CORS`, `PROVIDER_PORTAL_URL` and `AUTH_CORS` get its URL |

Every application uses **Build** tab → **Builder: Dockerfile** with **Build Path `/`**, **Docker File** `booking-services/<app>/Dockerfile` and **Docker Context Path** `.` (the repo root, since SC-1: the apps are in the root pnpm workspace; paths relative to the repo root, F-011), and **watch paths** `booking-services/<app>/**` plus the root `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, so a change to one app never redeploys another; a Medusa catalog change redeploys all of them. The "Build Path" column above is the app folder, not the Dokploy Build Path field.

### Shared core and release branches (plan §4–§5)

**Build from the repo root.** Booking services moved in its SC-1 PR (`docs/TASKS.md` → *Shared core*). For each app (`backend`, `storefront`, `provider-portal`) and the worker, in Dokploy:
- **Repository:** `medusa-platform` (Source tab → Provider: GitHub; Branch `main`). Projects created for the old `medusa-apps` repo get no changes from this repo until this is switched; if the repo isn't in the dropdown, give the Dokploy GitHub App access to it first (GitHub → Settings → Applications → Installed GitHub Apps → Configure → Repository access).
- **Docker File:** `booking-services/<app>/Dockerfile` (unchanged).
- **Docker Context Path:** `.` (the repo root) instead of `booking-services/<app>`.
- **Watch Paths:** `booking-services/<app>/**` (the worker: `booking-services/backend/**`) plus `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml` (the root files of the workspace). Since SC-2 (PayWay moved into the core) the backend and the worker also watch `packages/medusa-core/**`; since F-114 also `packages/kh-locations/**` (backends and storefront, plan §4.6).
- **When to switch:** once that app's SC-1 PR is green, change these fields and save **without** redeploying; then the PR merges and staging builds with the new fields. If a build fails, set the fields back and redeploy: the old image keeps running until then.

**Staging and production branches** (SC-3, before this category's first production deploy):
- **Staging** apps keep **Branch `main`**: every merge redeploys the changed apps.
- **Production** apps use **Branch `release/booking-services`**, Trigger **On Push**. Only you move it; Claude never does.
- **Release** (after checking staging), from your own terminal:
  ```bash
  git fetch origin && git push origin origin/main:refs/heads/release/booking-services
  ```
  To release an older checked commit instead, put its hash in place of `origin/main`.
- **Release order** (plan §8.2, D15): a change that reaches several categories (Medusa, pnpm, Node, the core) goes to production Ecommerce → POS → the other four, one at a time, the next after 24 hours of a clean run.
- **Optional record:** tag each release too, e.g. `git tag booking-services-<yyyy-mm-dd> origin/release/booking-services && git push origin booking-services-<yyyy-mm-dd>`. Dokploy still follows the branch; the tag is only a readable history.
- **Rollback:** move the branch back to the previous release, then run any `db:rollback` the release notes need (plan §8.2):
  ```bash
  git push --force origin <previous commit>:refs/heads/release/booking-services
  ```
  The previous commit is in the production app's **Deployments** tab, or in `git log origin/release/booking-services`.
- **GitHub protection** (once, SC-3): **Settings → Rules → Rulesets → New branch ruleset**, target `release/*`, turn on **Restrict updates**, **Restrict deletions** and **Block force pushes**, and add yourself to the **bypass list**, so only you can release and roll back.

## Deploy order (first time)

1. Create `booking-services-postgres` and `booking-services-redis`.
2. Deploy `booking-services-backend` (server). Migrations run on start. Check `https://api.example.com/health`.
3. Create the first admin user from the backend's Dokploy terminal:
   `docker-entrypoint.sh medusa user -e you@example.com -p <password>`
4. In the same terminal: `docker-entrypoint.sh medusa exec ./src/scripts/seed.js` (store USD default + KHR, Cambodia region, Phnom Penh location and delivery) and `docker-entrypoint.sh medusa exec ./src/scripts/seed-booking-demo.js` (a service per booking kind). Not `seed-initial-data.js` (demo goods, Europe region). Then in the admin: **Settings → Publishable API Keys** → the one key must list exactly **Default Sales Channel** → copy its `pk_…`.
5. Deploy `booking-services-worker` (same Build Path, worker overrides).
6. Put the publishable key and backend URL into the storefront's **Build arguments**, then deploy `booking-services-storefront`.
7. Set the final domains in the backend CORS variables and redeploy the backend.
8. Provider portal (P3-32): deploy `booking-services-provider-portal` (`COOKIE_SECRET`, `MEDUSA_BACKEND_URL`, `SHOPPER_IP_SECRET` = the backend's), then set the backend's `PROVIDER_CORS` and `PROVIDER_PORTAL_URL` to the portal's URL, add it to `AUTH_CORS`, and redeploy the backend and the worker (the worker sends the emails).

After the first deploy, every service can be redeployed, rebuilt or rolled back **independently**.

## How the pieces connect

- All clients reach the backend only over HTTP. No shared code, no shared files, no shared build.
- Backend CORS must list each client domain:
  - `STORE_CORS` = storefront domain
  - `ADMIN_CORS` = backend/admin domain
  - `AUTH_CORS` = every domain where someone logs in
- The storefront reaches the backend through the public `NEXT_PUBLIC_MEDUSA_BACKEND_URL` (build-time). Runtime `MEDUSA_BACKEND_URL` can be the backend's **internal** Dokploy hostname once starter change 6 in BUILD_PLAN.md §7.2 is applied (faster, private; copy the exact name Dokploy shows for the service, it may carry a suffix). Build-time URLs must be **public**, because the build runs on the build server.
- `NEXT_PUBLIC_*` values are baked in at build time. Changing one = rebuild that client.

## Providers (TASKS P3-31)

People who serve bookings sign in as the actor `provider` (plan §9.3 "Providers", D13). One provider is one person.
- **Staff:** the admin invites them on **Providers** for a staff calendar (an existing staff resource, or a new one) and gives them the **invite code**. They register with that email (`POST /auth/provider/emailpass/register`), accept with the code (`POST /providers/accept`), confirm their email and sign in. They see only their own calendar and no money.
- **Partners:** sign up on their own (`POST /auth/provider/emailpass/register`, then `POST /providers`), confirm their email and wait. Until the admin **approves** them, they can only read `/providers/me`, and their calendars offer no times in the shop. The admin can **suspend** them (their sign-in stops at once) and set their **commission rate** (P3-33).
- What a provider owns: their resources (`booking_resource.provider_id`) and their services (link `booking-provider-product`).
- **What a provider does for themself (P3-32):** sees the bookings on their own calendars, adds a walk-in and cancels (`/providers/me/bookings`). A partner also sets their weekly hours and days off (`/providers/me/resources/:id`, `…/days-off`) and adds their own services with lengths and prices (`/providers/me/services`); these are listed in the shop under Appointments and offer the partner's own times. A staff member's hours and services are set by the admin.
- **Public page (P3-32):** an approved partner has a page in the shop at `/<country>/providers/<handle>` with their photo, area, bio and services (`GET /store/booking/providers/:handle`). Staff and unapproved partners have none.
- **Money (P3-33):** the customer pays the shop. Each partner booking records the shop's commission at the partner's rate (`BOOKING_DEFAULT_COMMISSION_RATE` when unset, else 10%); staff bookings earn none. Cancelling with a refund cancels the commission; cancelling without one keeps it. Any other refund on the order (or a refund after the payout) holds the commission for the admin to **Keep** or **Cancel**. On `BOOKING_PAYOUT_DAY` (default the 1st) the worker makes last month's payout per partner and currency, with only the commissions whose order is paid (payments captured cover the total) and whose booking has ended; the rest waits for a later run; admin **Partner payouts** lists them to pay by transfer and **Mark paid** with the reference. Partners see it all under **Earnings** in the portal.
- Env: `PROVIDER_CORS` and `PROVIDER_PORTAL_URL` (the portal's origin for `/providers/*` and its verify link), and the portal's origin in `AUTH_CORS`. The portal itself is P3-32.

## Customer safety (TASKS P1-23 – P1-26)

- **Sign-in limits:** per IP (sign-in 20, sign-up 10, forgot password 10 a minute) and per account (10 wrong passwords lock that email for 15 minutes, from any IP). Set the same `SHOPPER_IP_SECRET` on the backend and every client that signs people in, or all shoppers share one limit.
- **Block a customer:** admin → Customers → a customer → **Access** card → Block (staff-only reason, optional end date) or Unblock. A blocked customer can't sign in, use a session they already have, open a new account or check out, also as a guest with the same email. **Blocked customers** above the customer list shows who is blocked.
- **Customer sign-in tools** (P1-26): the customer page's **Sign-in** card shows how they sign in (email and password, Google, or guest) and whether the email is verified; **Send password reset** emails them a reset link, **Mark email verified** confirms it by hand. A customer with orders can't be deleted (block them instead); one without orders can.
- **Attack alerts:** the staff Telegram group gets one message per IP or account every 30 minutes when a limit or a lockout triggers.
- **Sign in with Google** (P1-20, optional): set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL` (`https://<storefront>/api/auth/google/callback`) on the backend and worker, and build the storefront with `NEXT_PUBLIC_GOOGLE_SIGN_IN=true`. Use one Google client per business and environment (its consent screen shows this shop's name). Steps: `ecommerce/DOKPLOY_STAGING.md` "Sign in with Google".

## Independence rules

- Shared backend code comes only from `packages/medusa-core` (plan §4–§5); this category's own code stays here, and its clients never use the core. The Cambodian place list comes from the client-safe package `packages/kh-locations` (plan §4.6), used by the backend's admin address widgets and the storefront's address picker.
- This project has its **own** Postgres and Redis. Never point two businesses at the same database.
- A second business of the same type = a second Dokploy project built from the same folder, with its own env.
- To add another category's features to this business (e.g. POS for a marketplace), add that module to **this** backend; do not deploy a second backend.

## Services and tickets (TASKS P3-12)

- **A service** (haircut, massage, lesson) is a product **without a shipping profile** whose variants have **Manage inventory** off: one variant per length or staff level, with its length in the variant's metadata as `duration_minutes`. Its cart items need no shipping, so checkout skips the address and delivery steps. Link it to the resources that offer it (`POST /admin/booking/resources/:id` with `variant_ids`). Try it with `pnpm seed:booking-demo` (a service per booking kind, e.g. Haircut with stylist Sophea).
- **A visit at the customer's place** (kind B, TASKS P3-20: repairs, cleaning, installation) is a service whose **product** has `booking_kind` = `B` in its **Metadata** (admin → the product → Metadata). Booking it asks the customer for the **address** and **what needs doing**; both are required, kept on the booking (`address`, `notes`) and shown on the cart and order line, in the customer's bookings, in the admin **Bookings** page and in the provider portal. The demo seed adds "Air conditioner service" with technician Vannak in the category **Visits at your place**.
- **A trip from A to B** (kind C, TASKS P3-21: moving, transfers, driver for the day) is a service whose product Metadata has `booking_kind` = `C` and `trip_pricing` = `hours` or `zones`; each variant is a vehicle size, offered by vehicle resources (type equipment, capacity = how many of that size). The customer gives the **pickup** and **drop-off** address. **By the hour:** the variant's price is per hour, the customer picks whole hours from the variant's `min_hours` (Metadata, default 1) to 12, and the price is hours × the hourly price. **By zones:** admin **Trip zones** holds the areas and, per vehicle, the price and minutes of a trip between two of them (both ways). Either way the backend sets the price and checks the time's length; the cart keeps it as a custom price. Distance pricing (a maps service) comes later (owner, 2026-11-17). The demo seed adds **Moving truck** (by the hour) and **Airport transfer** (by zones) in the category **Trips**.
- **A scheduled departure** (kind D, TASKS P3-23: bus, van and boat routes, tours) is a service whose product Metadata has `booking_kind` = `D` (and optionally `max_seats`, default 10, the most seats one booking can take). Each route is a variant with its length (`duration_minutes`) and per-seat price. Its vehicle is a resource whose **weekly hours are its departures**, each window exactly one trip long (07:00–13:00 for a 6-hour bus), and whose **capacity is its seats**. The customer picks the seats and a departure ("37 seats left"); one booking takes all its seats at once (`booking.seats`), the line's quantity is the seat count (so Medusa prices seats × price) and can't be changed in the cart. The demo seed adds **Bus Siem Reap to Phnom Penh** and **Angkor sunrise tour** in the category **Departures**.
- **A rental by dates** (kind E, TASKS P3-22: tents, costumes, vehicles, rooms) is a service whose product Metadata has `booking_kind` = `E` and `rental_unit` = `day` (first to last day, inclusive) or `night` (check-in to check-out). Each size is a variant priced per day or night, offered by an item resource with **Booked by whole days** on (`whole_days`; no weekly hours) and a capacity = how many of it the shop has. The customer picks the dates; the backend books whole local days, never more items than the shop has (a check-out day is free for the next check-in), closes the range if any day in it is a day off, and sets the price (per unit × days or nights). The demo seed adds **Wedding tent** (by the day) and **Guesthouse room** (by the night) in the category **Rentals**.
- **Deposit and balance** (TASKS P3-26; owner: a percent per service, the balance at the shop or venue). A service's product Metadata `deposit_percent` (1–99) makes checkout charge that part of its lines (other lines in full): just before payment starts, the backend sets the cart's payment amount to the deposit. When the order is placed, the rest becomes an order payment collection marked as the booking balance, with the first booking's start as its due date. The admin's order page shows it as **Outstanding**; staff click **Mark as paid** when the customer pays at the shop or venue. Every hour the worker emails a balance reminder once, `BOOKING_BALANCE_REMINDER_DAYS` (default 2) days before the booking. The shop shows "Pay a 30% deposit now; the rest at the venue" on the service and "Pay now (deposit)" / "Balance at the venue" in the cart and order. The demo seed sets 30% on the moving truck and 50% on the wedding tent.
- **Quote first** (TASKS P3-27; owner: Booking's own quotes, paid online at checkout). A product with Metadata `quote_only: true` is priced on request: the shop shows "Price on quote" and a request form (signed-in customers), and it can't be booked straight away. Staff open **Quotes** in the admin, pick the calendar, start, hours and price, add a note and **Send quote**; the customer gets the `booking-quote` email (link to `STOREFRONT_URL`/account/quotes) and can accept within 7 days in Account → **Quotes**. Accepting books that time into the cart at the quoted price; they pay at checkout like any booking, and the quote is marked accepted when the order is placed. The demo seed adds "Full house move" with a "Moving crew" calendar.
- **Assign and reschedule** (TASKS P3-28). In the admin **Bookings** calendar, **Move** on a booking assigns it to another calendar (a person, vehicle or item that offers the same service) and/or another time; the length stays the same, and capacity and opening hours are checked as for a new booking. Customers use **Change time** in Account → Bookings to move a confirmed booking to another free time of the same length, up to `BOOKING_CANCEL_HOURS` before it starts (the same cutoff as a refunded cancellation); after that they contact the shop. The 24-hour reminder is sent again for the new time. **Jobs on Telegram:** every confirmed or moved booking is sent to whoever's calendar it's on. Set the calendar's chat in **Bookings** → "Telegram chat for jobs" (the person first messages the staff bot; use their chat ID) and the job goes to them directly through the `telegram-staff` provider (same `TELEGRAM_BOT_TOKEN`, no new variable); leave it empty and the staff group gets it with the calendar's name. When staff move a booking, the customer also gets the `booking-moved` email. Staff can also change a paid rental's dates or a trip's hours (**Change dates** / **Change hours** on the booking): the new length is priced again; cheaper lowers what's still due at the venue and refunds the rest of the difference, dearer adds the extra to pay at the venue.
- **Waitlist** (TASKS P3-29). When a day has no free time for a service, a signed-in customer can **Join the waitlist** on the service page. Every 15 minutes the worker's `booking-waitlist` job checks those days and emails everyone waiting once when a time is free again (a cancellation, a hold that ran out, a move, new hours); the first to book gets it. Customers see and leave their waitlist in Account → Bookings. Not for quote-only services, rentals, event tickets or trips.
- **Reviews** (TASKS P3-29). After a booking has taken place, the customer can **Write a review** (1–5 stars and a comment) in Account → Bookings, once per booking. It shows at once on the service's page with the average rating; staff hide or show reviews in the admin **Reviews** page.
- **Passes** (TASKS P3-29). Sell a pack of visits as an ordinary product with Metadata `pass_credits` (visits per pack), `pass_valid_days` (default 365) and `pass_for` (a list of service handles), and no shipping profile. When the order is placed the customer gets a pass; booking a covered service shows **Use my pass**, which books it at $0 and uses one credit when the order is placed. Cancelling within the cancellation policy gives the credit back. Customers see their passes in Account → Bookings. The demo seed adds "Haircut 5-pack".
- **Every week** (TASKS P3-29). In the booking picker a customer can tick "Repeat every week for 2–12 weeks": the same calendar and local time each week go into the cart together, at the normal price each, and are paid in one checkout. If any week isn't free, nothing is added and the customer picks another time. Each week is its own booking (move or cancel it on its own); Account → Bookings marks them "Weekly". Not for trips, departures, rentals, events or quote-only services.
- **Event packages** (TASKS P3-30). A package is a product with no shipping profile whose Metadata `package_items` lists its pieces by SKU: `{ "sku": "HAIRCUT-60", "day": 0, "time": "09:00" }` for a time on the event day (or `day` days after), `{ "sku": "TENT-50", "day": 0, "days": 1 }` for whole days of a rental. The customer picks the event date on the package's page; every piece gets a free calendar and they all go into the cart together, or none (the shop says which piece isn't free that day). The package's price is the whole price; the pieces are $0 lines, kept together until checkout, which confirms them together. The demo seed adds "Small wedding". The admin **Events** page shows each package with all its pieces; **Cancel event** cancels them all, and the cancellation policy decides the refund of the package's price (customers cancel the whole package from their account, never one piece). **À la carte:** with Metadata `package_mode: "a_la_carte"` (and `package_min`), the customer ticks the pieces they want (each piece can have a `label`); the chosen pieces are booked together the same way, each at its own price, and the package line is $0. The demo seed adds "Build your event". **Payment plan:** Metadata `payment_plan` (e.g. `[{"percent":30},{"percent":40,"days_before":30},{"percent":30,"days_before":7}]`, adding up to 100%) charges the first part at checkout and makes each later part its own outstanding balance, due that many days before the event; staff mark each paid, and the worker reminds before each due date (not for cancelled bookings).
- **Extras on a booking** (TASKS P3-25: packing boxes, a helper, insurance) are products with `booking_extra` = `true` in their Metadata (no shipping, priced per unit). A service offers them by listing their handles in its own Metadata `extras` (e.g. `packing-boxes,extra-helper,moving-insurance`). The customer picks quantities in the booking picker; they are added with the booking, each line tied to it (`booking_extra_for`). An extra can't be bought alone, can't move to another booking, and the cart won't check out an extra whose booking was removed (the shop's remove button takes a booking's extras with it). The demo seed offers three extras with the moving truck. Extras aren't offered in the rental and ticket pickers yet.
- **Event tickets by section** (kind F, TASKS P3-24: shows, concerts, workshops) follow Medusa's [Ticket Booking recipe](https://docs.medusajs.com/resources/recipes/ticket-booking) by section rather than numbered seat (owner, 2026-11-17). The product's Metadata has `booking_kind` = `F`; options **Show date** and **Section**; each variant (a date and a section) has `event_starts_at` in its Metadata, **manages inventory**, and its inventory item has **Requires shipping** off and a stocked quantity = that section's seats. Medusa itself refuses more tickets than are left, and checkout skips delivery. When the order is placed, each ticket gets its own code (`booking_ticket`), shown on the order page (only to the signed-in owner or the browser that placed the order, like the order itself: `GET /store/booking/tickets` answers 404 to anyone else) and emailed in one "Your tickets" email; admin **Tickets** looks a code up and lets the guest in once. The demo seed adds **Apsara dance show** (two Saturdays, Standard 60 seats $15, VIP 20 seats $30) in the category **Events**. Numbered seats with a seat map (the full recipe) aren't built.


## Tests

All test layers are in `docs/TEST_STRATEGY.md`; the commands in `docs/DEV_FLOW.md` (quick reference).

- Everything for this category on your machine (Kiri): `scripts/test/run.sh booking-services` (`--upgrade` adds the upgrade test).
- One layer: `scripts/test/stack-smoke.sh booking-services`, `scripts/test/e2e.sh booking-services` (browser tests in `e2e/booking-services/`), `scripts/test/upgrade.sh booking-services`, `scripts/test/resilience.sh booking-services`, `scripts/test/load.sh booking-services`. The test stack is `docker-compose.test.yml` in this folder.
- CI tests this category when a PR touches it; the nightly run tests it every night.
- After a deploy: `scripts/test/deploy-check.sh <api-url> <shop-url> [publishable-key]` (read-only). GitHub runs it on staging every 30 minutes (`STAGING_TARGETS` variable) and on production when the owner starts `release-check`.
- **A copy of the Dokploy staging on your Mac** (six services, HTTPS, mail, PayWay, Telegram, Google and Turnstile stand-ins, the runbook's seed and checks): `scripts/staging-local.sh booking-services up`, then `... booking-services e2e` (adds `staging-local.spec.ts` and `portal-staging.spec.ts`); `docs/STAGING_LOCAL.md`, Booking Services section.
