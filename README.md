# A2U — Self-Hosted Visual Workflow Automation Platform (v2.5.0)

A2U is a node-based workflow automation platform with PostgreSQL persistence (schema **v7**), multi-provider AI workflow generation and error fixing, durable background execution queues with lease fencing, multi-language workspaces (MN / EN / ZH / JA / KO), encrypted credential vaults, and isolated JavaScript sandbox runtimes.

## Core Architecture

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, and lazy-loaded Monaco Editor (`0.52.2`).
- **Backend**: Node.js (`>=22`), Express (`server.ts`), Drizzle ORM (`src/db/schema.ts`), PostgreSQL 17.
- **Background Runtime**: Independent queue worker (`deploy/worker.ts`) and lease-locked scheduler (`deploy/scheduler.ts`).
- **Isolated Code Runtimes**: Dedicated QuickJS-WASM runner (`execution-runner/`) and seccomp/network-isolated local sandbox (`local-sandbox/`), both disabled by default until explicitly approved.
- **Canonical Production Domain**: `https://a2u-node.cloud` (`www.a2u-node.cloud` redirects 301 to apex; port `3100` behind Apache TLS reverse proxy).

## Local Development

1. Copy `.env.example` to `.env` and set `DATABASE_URL` (or Cloud SQL parameters), `A2U_ENCRYPTION_KEY` (64 hex chars), and `SESSION_SECRET`.
2. Install dependencies and start dev server (runs Vite + Express on port `3000`):
   ```bash
   npm install
   npm run dev
   ```
3. Run verification checks:
   ```bash
   npm run lint
   npm run build
   node --experimental-transform-types --test \
     tests/runner-bridge.test.mjs tests/workspace-identity.test.mjs \
     tests/code-policy.test.mjs tests/paid-code-entitlement.test.mjs \
     tests/paid-payment-events.test.mjs tests/invoice-recipe.test.mjs \
     tests/free-recipe-quota.test.mjs tests/personal-ai.test.mjs \
     tests/plan-code-quota.test.mjs tests/canvas-navigation.test.mjs \
     tests/editor-history.test.mjs tests/execution-history.test.mjs \
     tests/runtime-heartbeat.test.mjs tests/ssrf-and-csrf.test.mjs
   bash tests/runtime-shell.test.sh
   python3 tests/local-sandbox-network.test.py
   ```

## Documentation Index

- [ARCHITECTURE.md](ARCHITECTURE.md) — Relational schema v7, queue reliability, and runtime isolation boundaries.
- [SECURITY.md](SECURITY.md) — Encryption, SSRF DNS-pinning, CSRF protection, auth, and sandbox policies.
- [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md) — Current v2.5.0 engineering changes, verified test results, and rollout checklist.
- [CHANGELOG.md](CHANGELOG.md) — Release history.
- [deploy/VPS_DEPLOYMENT_GUIDE.md](deploy/VPS_DEPLOYMENT_GUIDE.md) — AlmaLinux 8.10 / Rootful Podman / Apache TLS deployment & Restic backup guide.
