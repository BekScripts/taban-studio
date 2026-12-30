# syntax=docker/dockerfile:1
# The team app: `next build`, then only what its server needs to run. Built
# from the repository root (see .dockerignore), by deploy/compose.yaml. No
# setting is read at build time; the server checks them all when it starts.

FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    NEXT_TELEMETRY_DISABLED=1 \
    TABAN_STANDALONE=1
WORKDIR /src/web
COPY web ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    corepack pnpm install --frozen-lockfile --filter "@taban/studio..."
RUN corepack pnpm --filter @taban/studio run build

FROM node:24-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
# Only node itself runs here: no package manager.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
       /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /opt/taban
COPY --from=build /src/web/apps/studio/.next/standalone ./
COPY --from=build /src/web/apps/studio/.next/static ./apps/studio/.next/static
USER 10002:10002
CMD ["node", "apps/studio/server.js"]
