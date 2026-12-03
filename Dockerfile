# syntax=docker/dockerfile:1.7
# Multi-target image for web, worker and scheduler (task 12.2). Build for the ARM64 host:
#   docker buildx build --platform linux/arm64 --target web -t <registry>/actionpotential/web:<tag> .
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# npm retries a dropped registry connection instead of failing the whole build (ECONNRESET on slow or flaky networks, and
# under ARM64 emulation on an x86 laptop), and waits longer for a slow response.
ENV npm_config_fetch_retries=6 \
    npm_config_fetch_retry_mintimeout=20000 \
    npm_config_fetch_retry_maxtimeout=120000 \
    npm_config_fetch_timeout=600000 \
    npm_config_audit=false \
    npm_config_fund=false \
    npm_config_update_notifier=false
COPY package.json package-lock.json ./
# A clean install of exactly the committed lock file (CR-O02). The npm cache lives in a BuildKit cache mount, so a rerun after a
# network failure, and the worker and scheduler targets after the web one, reuse the packages already downloaded.
RUN --mount=type=cache,target=/root/.npm,sharing=locked npm ci --prefer-offline
COPY . .
RUN npm run build
RUN npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
# node-postgres verifies the server certificate for sslmode=require, and Node does not trust the Amazon RDS CA by default.
RUN mkdir -p /etc/ssl/rds && curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o /etc/ssl/rds/global-bundle.pem \
 && chmod 644 /etc/ssl/rds/global-bundle.pem && grep -q 'BEGIN CERTIFICATE' /etc/ssl/rds/global-bundle.pem
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/rds/global-bundle.pem
COPY --from=build --chown=node:node /app ./
USER node

FROM runtime AS web
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1
CMD ["npm", "start", "--", "-H", "0.0.0.0", "-p", "3000"]

# Two processes with their own entry points (CR-02 W3-L2, CR2-R36.2): the worker claims and runs jobs (src/main-worker.ts); the
# scheduler only enqueues them on their schedules and purges expired sessions (src/main-scheduler.ts), so no job runs twice
# at once in two containers.
FROM runtime AS worker
CMD ["node", "--experimental-strip-types", "src/main-worker.ts"]

FROM runtime AS scheduler
CMD ["node", "--experimental-strip-types", "src/main-scheduler.ts"]
