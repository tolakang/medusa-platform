# pos / pos-app

The shop counter app (TASKS P2-10): a Next.js **PWA** for the shop's tablets (decision D5). Cashiers sign in, pick a register, open a shift, scan items, add a customer, take payment (cash, card or QR), print the receipt and close the shift. It runs on top of the POS backend routes (`../backend`, TASKS P2-06).

Plain Next.js **16.4.5** + `@medusajs/js-sdk` **2.23.1** (TASKS V-04, V-06, F-110; started on Next.js 15 and 2.21.2), as the client standard asks for portals and the POS app; Tailwind with `@medusajs/ui-preset`.

## How it works

- **Server-side backend access.** The browser only talks to this app. Next.js server code calls Medusa with `@medusajs/js-sdk` (`src/lib/server/medusa.ts`, `jwtTokenStorageMethod: "nostore"`, so the SDK shared by all requests never stores a token).
- **Session.** Sign-in (`POST /auth/cashier/emailpass`) returns the cashier's JWT. The app keeps it in an httpOnly, SameSite=Strict cookie, sealed with AES-256-GCM under `COOKIE_SECRET` (`src/lib/session-seal.ts`). Page scripts never see the token. A 401 from the backend (expired token, deactivated cashier) signs the till out.
- **Proxy.** `/api/pos/*` forwards an allow-list of cashier routes to the backend's `/pos/*` with the token (`src/lib/proxy-path.ts`). POSTs must come from the app's own pages (Origin check).
- **First time.** An admin invites the cashier (Admin → `POST /admin/pos/cashiers`). The admin gets an **invite code** with the invitation and gives it to the cashier. On the sign-in page, *First time? Set your password* asks for the invited email, a password and that code, then registers and accepts the invitation (`/auth/cashier/emailpass/register`, then `/pos/cashiers/accept`).
- **Scanning.** USB and Bluetooth scanners type the code and press Enter into the focused field. Tablets whose browser has the `BarcodeDetector` API (Chrome on Android) also get a **Camera** button. The code matches a variant's barcode, EAN, UPC or SKU exactly.
- **Totals.** The cart total is an estimate from the scanned prices. The backend prices the sale again with promotions and tax, and the receipt shows the final total and the cash change from it.
- **No double sales (review 2, S7).** Each sale sends a `client_ref` (a new id whenever the cart, customer or promo changes). If the answer is lost and the cashier presses *Complete sale* again, the backend answers with the sale already recorded instead of recording it twice.
- **Shared tablet (F-161).** After a reload the till resumes only the signed-in cashier's own open shift (`src/lib/resume.ts`); anyone else lands on the register picker, whose *shift opened by someone else* step applies. Signing out forgets the register but keeps a saved sale of the open shift (it may be an unsure one); closing the shift deletes the saved sale.
- **Paying locks the sale (F-160).** While payment is open the cart, customer, promo code and scan field are locked, and Enter from the scan field or the Back button never completes the sale (`src/lib/payment-keys.ts`). The till does not yet send the price preview's total with the checkout (`expected_total`): the backend validator rejects unknown fields, so that waits for the backend check (follow-up). *Abandon sale* on an unsure sale asks first, and *Close shift* warns when a sale on the shift got no answer.
- **Card and QR** are taken on the shop's own terminal or KHQR stand; the sale records the method (TASKS F-038).
- **PWA.** `src/app/manifest.ts`, icons in `public/icons/`, and `public/sw.js`, which caches only static files. Sales and shifts always need the network: a sale can't be taken offline.
- **Health (F-163).** `GET /api/health` answers 200 only when `COOKIE_SECRET` and `MEDUSA_BACKEND_URL` are valid (503 names the missing one, never a value); it doesn't call the backend. Dokploy's health check uses it.
- **Zoom (F-164).** Pinch zoom stays on (WCAG 1.4.4); controls use `touch-action: manipulation`.
- **Receipt.** *Print receipt* uses the browser's print dialog, laid out for 80 mm paper (`globals.css` `@media print`).

## Run locally

```bash
# backend on :9000 (../backend README), then:
cp .env.example .env.local   # MEDUSA_BACKEND_URL=http://localhost:9000, COOKIE_SECRET=<16+ chars>
pnpm install --frozen-lockfile
pnpm dev                     # http://localhost:3000
```

Or the whole project: `~/.kiri/bin/docker --context kiri compose -f ../docker-compose.local.yml up -d` (same host ports as the other categories: run one local stack at a time).

## Verify

```bash
pnpm build && pnpm typecheck && pnpm test   # unit tests: cart, change, session seal, proxy allow-list
```

## Deploy (Dokploy)

Application `pos-pos-app`, Docker File `pos/pos-app/Dockerfile`, Docker Context Path `.` (the repo root), Watch Paths `pos/pos-app/**`, `pnpm-workspace.yaml`, `package.json`, `pnpm-lock.yaml`, port 3000. In the root pnpm workspace with its own `pnpm-lock.yaml`. Runtime variables: `NODE_ENV=production`, `PORT=3000`, `MEDUSA_BACKEND_URL` (the backend's internal hostname or public API URL), `COOKIE_SECRET` (required), `SHOPPER_IP_SECRET` (the backend's value, so sign-in limits count per cashier and not per app server), `CLIENT_IP_HEADER` (only behind another proxy). Build arguments `NEXT_PUBLIC_MEDUSA_BACKEND_URL` and `NEXT_PUBLIC_BASE_URL` are optional: server code uses the runtime `MEDUSA_BACKEND_URL` first (`src/lib/server/medusa.ts`). Steps: `../DOKPLOY_STAGING.md` Step 6. See `../README.md`.
