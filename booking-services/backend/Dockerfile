# =====================================================================
# booking-services / backend — Medusa server + worker (same image, two Dokploy apps)
#
# Dokploy: Build Type = Dockerfile, Build Path = /,
#   Docker File = booking-services/backend/Dockerfile, Docker Context Path = . (repo root),
#   Watch Paths = booking-services/backend/**, packages/medusa-core/**, packages/kh-locations/**,
#                 pnpm-workspace.yaml,
#                 package.json, pnpm-lock.yaml
#   (BUILD_PLAN.md §5.3, §8.1; F-011)
#   server app : MEDUSA_WORKER_MODE=server   (domain -> port 9000)
#   worker app : MEDUSA_WORKER_MODE=worker, DISABLE_MEDUSA_ADMIN=true,
#                RUN_MIGRATIONS=false        (no domain)
#
# Base images are fully qualified, so every builder (Kiri locally, Dokploy) resolves them the same way (BUILD_PLAN.md §7.1).
# =====================================================================
ARG NODE_VERSION=22

# ---------- build ----------
FROM docker.io/library/node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /repo
# pnpm store in a BuildKit cache mount: rebuilds reuse downloaded packages
# (TASKS T-01). The image never contains it.
ENV npm_config_store_dir=/pnpm-store

# Optional: absolute backend URL baked into the admin dashboard.
# Leave empty when the admin is served by this same app (recommended).
ARG MEDUSA_BACKEND_URL=""
ENV MEDUSA_BACKEND_URL=${MEDUSA_BACKEND_URL}
# Optional: upload ceiling in MB baked into the admin's own file-size check
# (admin.maxUploadFileSize is build-time). Empty = 5. Keep it equal to the
# runtime UPLOAD_MAX_FILE_SIZE_CEILING_MB (TASKS P1-12, F-027).
ARG UPLOAD_MAX_FILE_SIZE_CEILING_MB=""
ENV UPLOAD_MAX_FILE_SIZE_CEILING_MB=${UPLOAD_MAX_FILE_SIZE_CEILING_MB}

# Workspace manifests first, for the install cache. Exact pnpm version from
# the root package.json "packageManager".
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/medusa-core/package.json packages/medusa-core/pnpm-lock.yaml packages/medusa-core/
COPY packages/kh-locations/package.json packages/kh-locations/pnpm-lock.yaml packages/kh-locations/
COPY booking-services/backend/package.json booking-services/backend/pnpm-lock.yaml booking-services/backend/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    npm install -g "$(node -p "require('./package.json').packageManager")" \
 && pnpm install --frozen-lockfile --filter booking-services-backend...

# The shared packages first: the backend imports their built output
# (packages/medusa-core, and packages/kh-locations for the admin widgets, §4.6).
COPY packages/medusa-core packages/medusa-core
COPY packages/kh-locations packages/kh-locations
COPY booking-services/backend booking-services/backend
RUN pnpm --filter @medusa-platform/kh-locations build \
 && pnpm --filter @medusa-platform/medusa-core build \
 && pnpm --filter booking-services-backend build

# Production install: `medusa build` copies package.json as is, so its
# "catalog:" versions can't be installed inside .medusa/server. pnpm deploy
# (pnpm >= 12.2) resolves them into a portable node_modules (SC-1 proof).
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm --filter booking-services-backend --prod deploy /prod \
 && mkdir /out \
 && cp -R /prod/node_modules /out/node_modules \
 && cp -R booking-services/backend/.medusa/server/. /out/

# ---------- runtime ----------
FROM docker.io/library/node:${NODE_VERSION}-bookworm-slim AS runtime
# The base image's npm, npx and corepack aren't used at runtime; removing
# them drops their bundled packages (cross-spawn 7.0.6, a critical
# advisory in the nightly image scan, issue #178).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production \
    PORT=9000
WORKDIR /app

COPY --from=build --chown=node:node /out ./
COPY --chown=node:node booking-services/backend/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

USER node
EXPOSE 9000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["start"]
