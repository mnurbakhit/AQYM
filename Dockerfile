# ==============================================================================
# A2U AI Workflow Automation Platform — Production Containerfile / Dockerfile
# Base: Node.js 24 LTS Alpine · Non-root runtime · Port 3100 (configurable)
# Works with both Podman 4.9+ (podman build / podman-compose) and Docker
# ==============================================================================

FROM node:24-alpine AS builder

WORKDIR /app

# Install build toolchain only in builder stage
RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund

COPY . .

# Build production Vite frontend assets into /app/dist
RUN npm run build

# ------------------------------------------------------------------------------
# Runtime stage (minimal, non-root, hardened)
# ------------------------------------------------------------------------------
FROM node:24-alpine AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3100
ENV A2U_STRICT_SECURITY_HEADERS=true

# Create dedicated non-root user & writable runtime data directory
RUN addgroup -g 1001 -S a2u \
 && adduser -u 1001 -S -G a2u -h /app a2u \
 && apk add --no-cache wget ca-certificates tzdata \
 && mkdir -p /app/.flowcraft-data /app/logs \
 && chown -R a2u:a2u /app

COPY --from=builder --chown=a2u:a2u /app/package.json ./package.json
COPY --from=builder --chown=a2u:a2u /app/node_modules ./node_modules
COPY --from=builder --chown=a2u:a2u /app/dist ./dist
COPY --from=builder --chown=a2u:a2u /app/server.ts ./server.ts
COPY --from=builder --chown=a2u:a2u /app/serverStore.ts ./serverStore.ts
COPY --from=builder --chown=a2u:a2u /app/serverBilling.ts ./serverBilling.ts
COPY --from=builder --chown=a2u:a2u /app/serverBillingCredentials.ts ./serverBillingCredentials.ts
COPY --from=builder --chown=a2u:a2u /app/serverCrypto.ts ./serverCrypto.ts
COPY --from=builder --chown=a2u:a2u /app/serverEnvironment.ts ./serverEnvironment.ts
COPY --from=builder --chown=a2u:a2u /app/serverExchangeRate.ts ./serverExchangeRate.ts
COPY --from=builder --chown=a2u:a2u /app/serverFreeAiPool.ts ./serverFreeAiPool.ts
COPY --from=builder --chown=a2u:a2u /app/serverMntPayments.ts ./serverMntPayments.ts
COPY --from=builder --chown=a2u:a2u /app/serverPaymentHttp.ts ./serverPaymentHttp.ts
COPY --from=builder --chown=a2u:a2u /app/serverSupportMailer.ts ./serverSupportMailer.ts
COPY --from=builder --chown=a2u:a2u /app/serverWorkspacePaymentSecrets.ts ./serverWorkspacePaymentSecrets.ts
COPY --from=builder --chown=a2u:a2u /app/src ./src
COPY --from=builder --chown=a2u:a2u /app/deploy/worker.ts ./deploy/worker.ts
COPY --from=builder --chown=a2u:a2u /app/deploy/scheduler.ts ./deploy/scheduler.ts
COPY --from=builder --chown=a2u:a2u /app/tsconfig.json ./tsconfig.json

USER a2u

EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1 || exit 1

CMD ["npx", "tsx", "server.ts"]
