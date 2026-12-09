# marketplace / vendor-portal

Vendor portal for the marketplace category (BUILD_PLAN §9.6, TASKS P6-09): vendors open a shop, add products, fulfil their orders and follow their payouts. A plain Next.js app (plan §7.2), copied from Reseller's seller portal (`reseller/seller-portal`) and changed for vendors.

- **Sign-in and sign-up** (`/login`): a new vendor opens a shop here (register at `/auth/vendor/emailpass/register`, then `POST /vendors`, P6-03). The shop waits for the marketplace's approval; until then the pages show a notice and no data.
- **Overview** (`/`): orders to fulfil and what's earned but not paid out yet.
- **Products** (`/products`): the vendor's products with their status and **quantity in stock** (editable), and a form to add one (name, description, one price, SKU, "Track stock" and quantity; "send for review" or "keep as a draft"). The marketplace publishes it (P6-04, P6-07). Editing a product that isn't on sale saves it and sends it for review, or, when the marketplace doesn't require approval (`approval_required: false` from `GET /vendors/products`), publishes it ("Save and publish"). Stock sits at the vendor's own location (P6-15, F-080); untick "Track stock" for made-to-order products.
- **Orders** (`/orders`): the vendor's own orders (its child order of each checkout, P6-05) with items, delivery address, its payout per order, and **Mark fulfilled** (`POST /vendors/me/orders/:id/fulfillments`, which takes the reserved stock; P6-10).
- **Payouts** (`/payouts`): monthly payouts and what's not paid out yet (`/vendors/me/payouts`, P6-06).

**Email confirmation (review 2, A3):** a vendor confirms their sign-in email before they can sign in, and the marketplace can approve a shop only after that. Sign-up and sign-in ask the backend to email the link (`metadata: { actor: "vendor" }`, so it opens this portal's `/verify-account`, which needs no session). The backend builds the link from `VENDOR_PORTAL_URL` (or the first `VENDOR_CORS` origin).

**Per-IP limits:** set `SHOPPER_IP_SECRET` to the backend's value, so the backend counts sign-in and sign-up attempts per vendor's own IP.

**Security:** the backend token is sealed in an httpOnly cookie (`vendor_session`, AES-256-GCM under `COOKIE_SECRET`, 8 hours); pages and server actions call the backend from this app's server only, so the browser never holds the token. A refused token (401) signs the vendor out; a backend outage shows the error page.

## Env

- **Runtime** (`.env.example`): `MEDUSA_BACKEND_URL` (internal Dokploy hostname; it wins over the build args), `COOKIE_SECRET` (this portal's own, required, 16+ characters: `openssl rand -hex 32`), `SHOPPER_IP_SECRET` (the backend's value), `CLIENT_IP_HEADER`, `PORT=3000`, and `NEXT_PUBLIC_BASE_URL` (this portal's public URL; the server uses it for sign-out and sign-in redirects, empty = the proxy's `X-Forwarded-Host`). It is a **runtime** variable, not a build argument: the server reads it from the environment (F-182).
- **Build-time** (optional, the Dockerfile's `ARG`): `NEXT_PUBLIC_MEDUSA_BACKEND_URL`. The server calls use `MEDUSA_BACKEND_URL || NEXT_PUBLIC_MEDUSA_BACKEND_URL` (`src/lib/server/medusa.ts`), so leave them empty when the runtime value is set.
- **On the backend and worker:** `VENDOR_CORS` = this portal's origin (also added to `AUTH_CORS`), `VENDOR_PORTAL_URL` = its public URL for email links (empty = the first `VENDOR_CORS` origin).

## Deploy (Dokploy)

Build Path `/`, Docker File `marketplace/vendor-portal/Dockerfile`, Docker Context Path `.` (repo root), Watch Paths `marketplace/vendor-portal/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, domain → port 3000. Order and backend settings: `../README.md`.

## Forms

The settings, add-product and edit-product forms use `useKeptForm` (`src/components/use-kept-form.ts`): React 19 empties an uncontrolled `<form action>` after the action finishes, even when it refused the save (F-263), so the form submits through `onSubmit` and keeps what was typed.

## Verify

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test        # format helpers and the sealed session cookie
docker build -f Dockerfile -t marketplace-vendor-portal:check ../..   # context: the repo root
```

Or from the repo root: `scripts/verify.sh marketplace/vendor-portal --image`. The local stack has it as `vendor-portal` in `../docker-compose.local.yml`.
