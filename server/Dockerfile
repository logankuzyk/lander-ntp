# Build from the repository root: docker build --file server/Dockerfile .
FROM node:24.24.0-slim AS base
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./

FROM base AS build
RUN npm ci --no-audit --no-fund
COPY server/build.mjs ./
COPY server/src ./src
# The files outside server/ that it imports. A new one goes here, in /.dockerignore and in the
# paths of .github/workflows/server-image.yml.
COPY PRIVACY.md ../PRIVACY.md
COPY src/billing/shared ../src/billing/shared
COPY src/sync/shapes ../src/sync/shapes
COPY src/photos/rotation.ts ../src/photos/rotation.ts
COPY src/photos/own/id.ts ../src/photos/own/id.ts
COPY src/settings/weatherFields.ts ../src/settings/weatherFields.ts
RUN npm run build
# Those of sharp for other systems, which npm installs as well.
RUN rm -rf node_modules/@img/*musl* node_modules/@img/*wasm*

FROM base AS runtime
# Omitting optional too keeps out better-auth's optional peers, which are dev dependencies here.
RUN npm ci --omit=dev --omit=optional --no-audit --no-fund && npm cache clean --force
# Sharp's binaries are optional dependencies too. The build has them, for this platform and as locked.
COPY --from=build /app/server/node_modules/@img ./node_modules/@img
COPY --from=build /app/server/dist ./dist

LABEL org.opencontainers.image.source="https://github.com/logankuzyk/lander-ntp"
ENV NODE_ENV=production \
  DATABASE_PATH=/data/lander.sqlite \
  OBJECT_STORE_DIR=/data/objects
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
