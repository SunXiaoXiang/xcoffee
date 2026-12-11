# Multi-stage build: shared + admin SPA + server, then slim runtime image.
FROM node:22-bookworm-slim AS build
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/admin/package.json apps/admin/
COPY apps/miniapp/package.json apps/miniapp/

RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/server apps/server
COPY apps/admin apps/admin
COPY scripts scripts

RUN pnpm --filter @xcoffee/shared build \
  && pnpm --filter @xcoffee/admin build \
  && pnpm --filter @xcoffee/server run build:server-only

FROM node:22-bookworm-slim AS runtime
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate \
  && apt-get update \
  && apt-get install -y --no-install-recommends sqlite3 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/app/data/xcoffee.db
ENV UPLOAD_DIR=/app/uploads
ENV ADMIN_DIST_DIR=/app/apps/admin/dist

COPY --from=build /app/package.json /app/pnpm-workspace.yaml /app/pnpm-lock.yaml ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/apps/admin/dist ./apps/admin/dist
COPY --from=build /app/apps/admin/package.json ./apps/admin/package.json
COPY --from=build /app/scripts ./scripts

RUN mkdir -p /app/data /app/uploads /app/backups

EXPOSE 3000
CMD ["node", "apps/server/dist/index.js"]
