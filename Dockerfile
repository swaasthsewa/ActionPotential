# Multi-target image for web, worker and scheduler (task 12.2). Build for the ARM64 host:
#   docker buildx build --platform linux/arm64 --target web -t <registry>/actionpotential/web:<tag> .
# UNVERIFIED: written without Docker or the npm registry.
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# Use `npm ci` once package-lock.json is committed.
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund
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

# The worker process runs the job loop and the schedule loop (src/main-worker.ts). Job claims and schedule keys are idempotent,
# so running the `scheduler` target next to it only duplicates ticks that do nothing.
FROM runtime AS worker
CMD ["node", "--experimental-strip-types", "src/main-worker.ts"]

FROM runtime AS scheduler
CMD ["node", "--experimental-strip-types", "src/main-worker.ts"]
