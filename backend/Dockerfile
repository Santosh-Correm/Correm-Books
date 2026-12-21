# CORREM BOOKS backend: the API gateway (dist/server.js) and the worker
# (dist/worker.js) share this image; docker-compose picks the command.
# Runs as the non-root user uid 1000 (suite rule). No secrets are baked in:
# configuration comes from the env file created by deploy/setup-env.sh.

FROM node:24-bookworm-slim AS build
WORKDIR /app
# Build tools for any native module that has no prebuilt binary, plus CA certificates.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# "npm ci" runs postinstall (prisma generate), which needs the Prisma schemas and configs.
# Generating needs no database: the configs fall back to a placeholder URL.
COPY prisma ./prisma
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
# Generates the Prisma clients, then compiles TypeScript to dist/.
RUN npm run build \
 && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4100
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# The node image's "node" user is uid/gid 1000.
COPY --from=build --chown=1000:1000 /app/package.json ./package.json
COPY --from=build --chown=1000:1000 /app/node_modules ./node_modules
COPY --from=build --chown=1000:1000 /app/dist ./dist
# Migrations and Prisma configs are needed by "npm run migrate:dist".
COPY --from=build --chown=1000:1000 /app/prisma ./prisma
RUN mkdir -p /var/data/correm-books && chown 1000:1000 /var/data/correm-books
USER 1000:1000
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4100)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.js"]
