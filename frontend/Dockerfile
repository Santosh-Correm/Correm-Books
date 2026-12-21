# CORREM BOOKS frontend: the built single-page app served by Nginx, which also
# proxies /api and /health to the backend gateway on the app's private network.
# Runs as the non-root user uid 1000 (suite rule). The page Content-Security-Policy
# and the Bubble loader are written at start-up from the container environment.

FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Only values that are safe to publish may be VITE_ variables (compiled into the bundle).
ARG VITE_APP_NAME="CORREM BOOKS"
ARG VITE_APP_VERSION=1.0.0
ENV VITE_APP_NAME=${VITE_APP_NAME} VITE_APP_VERSION=${VITE_APP_VERSION}
RUN npm run build \
 && find dist -name '*.map' -delete   # never ship source maps to production

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime
USER root
# envsubst (gettext) renders the config templates at start-up.
RUN apk add --no-cache gettext \
 && rm -f /etc/nginx/conf.d/default.conf \
 && mkdir -p /var/cache/nginx /tmp/nginx /etc/nginx/correm \
 && chown -R 1000:1000 /var/cache/nginx /tmp/nginx /etc/nginx/conf.d /etc/nginx/correm /usr/share/nginx/html
COPY --chown=1000:1000 deploy/nginx.conf.template /etc/nginx/correm/default.conf.template
COPY --chown=1000:1000 --chmod=0755 deploy/40-suite-bubble.sh /docker-entrypoint.d/40-suite-bubble.sh
COPY --from=build --chown=1000:1000 /app/dist /usr/share/nginx/html
ENV BACKEND_UPSTREAM=backend:4100 \
    SUITE_FRAME_ORIGINS="" \
    SUITE_BUBBLE_ORIGIN="" \
    SUITE_BUBBLE_LOADER_URL=""
USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/health || exit 1
