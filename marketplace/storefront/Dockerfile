# =====================================================================
# marketplace / storefront — Next.js (customer storefront)
#
# Dokploy: Build Type = Dockerfile, Build Path = /,
#   Docker File = marketplace/storefront/Dockerfile,
#   Docker Context Path = . (repo root),
#   Watch Paths = marketplace/storefront/**, packages/kh-locations/**, pnpm-workspace.yaml, package.json, pnpm-lock.yaml  (BUILD_PLAN.md §5.3)
#   Environment -> Build-time Arguments: the ARG values below
#   Environment -> Runtime variables   : see .env.example
#   Domain -> port 8000
#   Full steps: marketplace/DOKPLOY_STAGING.md (setup from zero) and marketplace/README.md.
#
# NEXT_PUBLIC_* values are baked into the JS bundle at build time, so
# changing one requires a rebuild (Dokploy: Rebuild).
# Requires `output: "standalone"` in next.config.
# =====================================================================
ARG NODE_VERSION=22

# ---------- build ----------
FROM docker.io/library/node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
# pnpm store in a BuildKit cache mount: rebuilds reuse downloaded packages
# (TASKS T-01). The image never contains it.
ENV npm_config_store_dir=/pnpm-store
ENV NEXT_TELEMETRY_DISABLED=1

# ---- build-time arguments (set in Dokploy "Build-time Arguments") ----
# PUBLIC backend URL, e.g. https://api.example.com (used by the browser and the build; baked in)
ARG NEXT_PUBLIC_MEDUSA_BACKEND_URL=""
ENV NEXT_PUBLIC_MEDUSA_BACKEND_URL=${NEXT_PUBLIC_MEDUSA_BACKEND_URL}
# Publishable API key (Admin > Settings > Publishable API Keys)
ARG NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=""
ENV NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=${NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY}
# The shop's name in the header, footer and page titles.
ARG NEXT_PUBLIC_SHOP_NAME=""
ENV NEXT_PUBLIC_SHOP_NAME=${NEXT_PUBLIC_SHOP_NAME}
ARG NEXT_PUBLIC_MANUAL_PAYMENT_LABEL=""
ENV NEXT_PUBLIC_MANUAL_PAYMENT_LABEL=${NEXT_PUBLIC_MANUAL_PAYMENT_LABEL}
ARG NEXT_PUBLIC_CONTACT_URL=""
ENV NEXT_PUBLIC_CONTACT_URL=${NEXT_PUBLIC_CONTACT_URL}
# The vendor portal's public URL: the footer's "Sell on <shop>" link (optional).
ARG NEXT_PUBLIC_VENDOR_PORTAL_URL=""
ENV NEXT_PUBLIC_VENDOR_PORTAL_URL=${NEXT_PUBLIC_VENDOR_PORTAL_URL}
# This storefront's public URL, e.g. https://shop.example.com
ARG NEXT_PUBLIC_BASE_URL=""
ENV NEXT_PUBLIC_BASE_URL=${NEXT_PUBLIC_BASE_URL}
# Fallback country code (ISO-2 lowercase)
ARG NEXT_PUBLIC_DEFAULT_REGION="kh"
ENV NEXT_PUBLIC_DEFAULT_REGION=${NEXT_PUBLIC_DEFAULT_REGION}
# Stripe publishable key (empty if not using Stripe)
ARG NEXT_PUBLIC_STRIPE_KEY=""
ENV NEXT_PUBLIC_STRIPE_KEY=${NEXT_PUBLIC_STRIPE_KEY}
# CAPTCHA on sign-in / sign-up / forgot password (TASKS P1-21): must match
# the backend's CAPTCHA_PROVIDER. Empty = no CAPTCHA widget.
ARG NEXT_PUBLIC_CAPTCHA_PROVIDER=""
ENV NEXT_PUBLIC_CAPTCHA_PROVIDER=${NEXT_PUBLIC_CAPTCHA_PROVIDER}
ARG NEXT_PUBLIC_GOOGLE_SIGN_IN=""
ENV NEXT_PUBLIC_GOOGLE_SIGN_IN=${NEXT_PUBLIC_GOOGLE_SIGN_IN}
ARG NEXT_PUBLIC_CAPTCHA_SITE_KEY=""
ENV NEXT_PUBLIC_CAPTCHA_SITE_KEY=${NEXT_PUBLIC_CAPTCHA_SITE_KEY}
# Hostname of product images (your S3/R2 bucket) for next/image
ARG S3_IMAGE_HOSTNAME=""
ENV S3_IMAGE_HOSTNAME=${S3_IMAGE_HOSTNAME}
# Allowed image path pattern
ARG S3_IMAGE_PATHNAME="/**"
ENV S3_IMAGE_PATHNAME=${S3_IMAGE_PATHNAME}

# Workspace manifests first (root pnpm workspace, Medusa catalog; BUILD_PLAN.md
# §4.3). Exact pnpm version from the root package.json "packageManager".
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/kh-locations/package.json packages/kh-locations/pnpm-lock.yaml packages/kh-locations/
COPY marketplace/storefront/package.json marketplace/storefront/pnpm-lock.yaml marketplace/storefront/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    npm install -g "$(node -p "require('./package.json').packageManager")" \
 && pnpm install --frozen-lockfile --filter marketplace-storefront...

# The client-safe place list (BUILD_PLAN.md §4.6): built before the app.
COPY packages/kh-locations packages/kh-locations
RUN pnpm --filter @medusa-platform/kh-locations build

COPY marketplace/storefront marketplace/storefront
WORKDIR /repo/marketplace/storefront
RUN pnpm build

# ---------- runtime ----------
FROM docker.io/library/node:${NODE_VERSION}-bookworm-slim AS runtime
# The base image's npm, npx and corepack aren't used at runtime; removing
# them drops their bundled packages (cross-spawn 7.0.6, a critical
# advisory in the nightly image scan, issue #178).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=8000
WORKDIR /app

COPY --from=build --chown=node:node /repo/marketplace/storefront/.next/standalone ./
COPY --from=build --chown=node:node /repo/marketplace/storefront/.next/static ./.next/static
COPY --from=build --chown=node:node /repo/marketplace/storefront/public ./public

USER node
EXPOSE 8000
CMD ["node", "server.js"]
