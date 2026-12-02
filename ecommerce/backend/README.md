# ecommerce / backend

Medusa **2.23.1** (since 2026-12-02, TASKS F-110; earlier 2.21.2 until 2026-11-06, then 2.22.3, then 2.22.6 from 2026-11-10) backend for the ecommerce category. One image, deployed twice (server + worker). Standard: `BUILD_PLAN.md` §7.1. Medusa reference: `docs/MEDUSA_SKILL.md`.

**Starter:** `medusajs/dtc-starter` `apps/backend` at commit **`15ef93d`** (2026-10-02, Medusa 2.21.2; synced from `e3a237c9b877`: the starter's changes since were the 2.21.2 package bump, done with `scripts/update-medusa.sh`, and `engines.node` `>=22.22.0`; now `>=22.23.4`). Changes from the starter:
- In the root pnpm workspace (since SC-1): settings and Medusa pins (catalog, `"catalog:"`) in the root `pnpm-workspace.yaml`; the app keeps its own `pnpm-lock.yaml` (`sharedWorkspaceLockfile: false`); pnpm version = the root `package.json` `packageManager`. Shared code from `packages/medusa-core` (`workspace:*`).
- Env-driven `medusa-config.ts`: Redis modules (caching + `@medusajs/caching-redis`, event bus, workflow engine, locking), S3, worker mode, admin, `DATABASE_SSL`.
- `src/migration-scripts/initial-data-seed.ts` moved out: migration scripts run on every `db:migrate`, so the demo seed must not ship there. The seeds now live in `packages/medusa-core/src/scripts`; `src/scripts/*.ts` are one-line re-exports. Run them by hand. Because it now runs after the first boot, it reuses the store, sales channel and publishable key Medusa created then (`createDefaultsWorkflow`) instead of creating a second channel and key (TASKS F-017; test `integration-tests/http/seed-initial-data.spec.ts`).
- Scripts added: `typecheck`, `predeploy` (safe migrate flags), `seed:*`, `--passWithNoTests` on module and unit tests.

## Run locally
```bash
~/.kiri/bin/docker --context kiri compose -f ../docker-compose.local.yml up -d postgres redis
# categories share host ports (55432, 56379, 9000, 8000; POS also 3000): run one local stack at a time
cp .env.example .env    # then set DATABASE_URL=postgres://medusa:medusa@localhost:55432/ecommerce etc.
pnpm install --frozen-lockfile
pnpm medusa db:migrate --execute-safe-links --execute-safe-search
pnpm dev                                    # http://localhost:9000/app
pnpm medusa user -e admin@example.com -p <password>
# Product images (TASKS P1-11): upload JPEG (quality ~80), PNG or WebP, about 1600 px on
# the longest side, max 0.8 MB (≈ 800 KB) by default; admins change the limit in Settings → Store (up to
# UPLOAD_MAX_FILE_SIZE_CEILING_MB, default 5, also a build arg); SVG is rejected. The shop serves images
# as uploaded, so smaller files load faster for customers.
# Notifications (TASKS P1-04): order.placed → customer email (Resend) + staff alert (Telegram).
# Without RESEND_API_KEY / TELEGRAM_BOT_TOKEN both channels only log (notification-local).
# Customer updates on Telegram (TASKS P1-17): a separate customer bot; the order page links to it,
# the customer taps Start, the bot confirms the order and reports shipped / delivered / canceled
# and each refund (D16: the refund also goes by email; never to the staff group).
# Env TELEGRAM_CUSTOMER_*, webhook POST /telegram/webhook, setup: src/scripts/telegram-set-webhook.ts.
# Payments (TASKS P1-03): ABA PayWay provider pp_payway_payway (from the shared core: packages/medusa-core, providers/payway) when PAYWAY_MERCHANT_ID
# and PAYWAY_API_KEY are set; callback /hooks/payment/payway_payway; add it to the region in the admin.
# Refunds (and cancelling a paid order) go through PayWay's Refund API with PAYWAY_RSA_PUBLIC_KEY.
pnpm seed                                   # always first: Cambodia region, USD default + KHR, tax region, Phnom Penh delivery (TASKS P1-02)
pnpm seed:initial                           # optional: Europe region, 4 demo products; keeps the default currency (F-101)
pnpm seed:demo-products                     # optional: 50 demo products; needs seed:initial first
# Databases seeded before F-101 may have EUR as default and no KHR: Admin → Settings → Store, set USD, add KHR.
```

## Verify (DEV_FLOW §5)
```bash
pnpm build && pnpm typecheck
DB_HOST=localhost DB_PORT=55432 DB_USERNAME=medusa DB_PASSWORD=medusa pnpm test:integration:http
~/.kiri/bin/docker --context kiri build -f Dockerfile -t ecommerce-backend:check ../..   # context: the repo root
```

## Deploy
See `../README.md` (Dokploy). Env: `.env.example`. Keep `DATABASE_SSL=false` for the Dokploy internal Postgres.
