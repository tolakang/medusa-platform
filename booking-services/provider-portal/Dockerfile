# =====================================================================
# booking-services / provider-portal — Next.js (provider portal)
#
# Dokploy: Build Type = Dockerfile, Build Path = /,
#   Docker File = booking-services/provider-portal/Dockerfile,
#   Docker Context Path = . (repo root),
#   Watch Paths = booking-services/provider-portal/**, pnpm-workspace.yaml, package.json, pnpm-lock.yaml  (BUILD_PLAN.md §5.3)
#   Environment -> Build-time Arguments: the ARG values below
#   Environment -> Runtime variables   : see .env.example
#   Domain -> port 3000
#
# NEXT_PUBLIC_* values are baked into the JS bundle at build time, so
# changing one requires a rebuild (Dokploy: Rebuild).
#
# STATUS: app code added (TASKS P3-32). next.config.js sets
# `output: "standalone"`; the build needs no backend and no build args (the
# NEXT_PUBLIC_* values below are only a fallback for MEDUSA_BACKEND_URL).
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
# Public backend URL the browser calls, e.g. https://api.example.com
ARG NEXT_PUBLIC_MEDUSA_BACKEND_URL=""
ENV NEXT_PUBLIC_MEDUSA_BACKEND_URL=${NEXT_PUBLIC_MEDUSA_BACKEND_URL}
# (This app's public URL, NEXT_PUBLIC_BASE_URL, is a RUNTIME variable: the server reads it
# when it builds redirects, so it is not a build argument here, F-182.)

# Workspace manifests first (root pnpm workspace, Medusa catalog; BUILD_PLAN.md
# §4.3). Exact pnpm version from the root package.json "packageManager".
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY booking-services/provider-portal/package.json booking-services/provider-portal/pnpm-lock.yaml booking-services/provider-portal/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    npm install -g "$(node -p "require('./package.json').packageManager")" \
 && pnpm install --frozen-lockfile --filter booking-services-provider-portal

COPY booking-services/provider-portal booking-services/provider-portal
WORKDIR /repo/booking-services/provider-portal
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
    PORT=3000
WORKDIR /app

COPY --from=build --chown=node:node /repo/booking-services/provider-portal/.next/standalone ./
COPY --from=build --chown=node:node /repo/booking-services/provider-portal/.next/static ./.next/static
COPY --from=build --chown=node:node /repo/booking-services/provider-portal/public ./public

USER node
EXPOSE 3000
CMD ["node", "server.js"]
