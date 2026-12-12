# A2U v2.5.0 — Development & Verification Status

This document records the exact current state of the **A2U Self-Hosted Professional Production Edition (v2.5.0)** codebase, security hardening, UX fixes, deployment assets, verified checks, and operator rollout requirements.

## 1. Completed Engineering Changes (v2.5.0)

### Backend Security, SSRF & Authentication Hardening
- **DNS-Pinned Outbound Fetch (`serverSsrf.ts`)**:
  - `resolveValidatedTarget` validates protocol (`http:` / `https:`), forbids embedded URL credentials, blocks loopback, private RFC1918, CGNAT (`100.64.0.0/10`), link-local/cloud metadata (`169.254.0.0/16`, `metadata.google.internal`), `.localhost`/`.local`/`.internal`, numeric/hex/octal hosts, and full 8-hextet parsed IPv6 private/mapped/NAT64/6to4 addresses (`::1`, `::ffff:127.0.0.1`, normalized `::ffff:7f00:1`, `0:0:0:0:0:ffff:...`, `64:ff9b::`, `2002::`, `fc00::/7`, `fe80::/10`).
  - `safeOutboundFetch` executes outbound requests via `node:http` / `node:https` with a custom DNS `lookup` pinning the pre-validated IP address (blocking DNS-rebinding TOCTOU) while preserving TLS SNI `servername` on HTTPS.
  - Cross-origin redirects strip `Authorization`, `Cookie`, `Proxy-Authorization`, `X-API-Key`, `X-Auth-Token`, and `X-Shopify-Access-Token`; `301`/`302`/`303` downgrade non-GET/HEAD requests to `GET` without request body/`Content-Type`/`Content-Length`; redirects obey `maxRedirects`; responses enforce a streaming `maxBytes` cap (default 5 MiB).
- **Custom Payment Gateway SSRF Guard (`serverBillingCredentials.ts`, `serverPaymentHttp.ts`)**:
  - `isBlockedCustomHost` delegates directly to `isBlockedHostname` in `serverSsrf.ts`.
  - `providerJson` in `serverPaymentHttp.ts` uses `safeOutboundFetch(..., true, 0)` with SSRF protection enabled and zero redirects allowed.
- **Fail-Closed Proxy & Origin-Validated CSRF (`server.ts`, `src/engine/executor.ts`, `src/components/NodeInspectorModal.tsx`)**:
  - `POST /api/http-proxy` enforces `requireAuth` and always uses the verified `authUser`.
  - `proxyHttp` in `src/engine/executor.ts` and `handleDetectTelegramBot` in `src/components/NodeInspectorModal.tsx` send `{ attachAuth: true }`, and saved encrypted Telegram bot credentials resolve server-side via `credentialId`.
  - `hasValidCsrfCheck` validates present `Origin` headers strictly against configured origins (`A2U_SITE_ORIGIN`, `A2U_PERSONAL_AI_ORIGIN`, `APP_URL`, or exact request `Host`) instead of allowing `X-Requested-With` to bypass mismatched `Origin` headers.

### Workflow Editor & Dashboard UX Fix
- **Editor-Exit Stale Notice Fix (`src/utils/runNotice.ts`, `src/App.tsx`)**:
  - Extracted pure notice visibility helpers (`shouldDisplayRunNotice`, `clearEditorRunNotice`).
  - Replaced unguarded section transitions with `navigateToSection` and `selectWorkflow`, clearing editor-scoped runtime/paid-plan/translate notices immediately when exiting the workflow editor, returning to the public site, or switching active workflows, and preventing late async run completions from flashing stale notices outside the editor.
  - Preserved intentional `insights` plan-limit notices (`{ keepNotice: true }`) and AI-generated workflow arrival notices.

### Runtime, Domain Migration & Deployment Assets
- **Canonical Domain & Apache Vhost (`deploy/apache/a2u-node.cloud.conf.example`, `.env.example`)**:
  - Configured canonical HTTPS origin `https://a2u-node.cloud`, `https://www.a2u-node.cloud` -> `301 https://a2u-node.cloud`, Let's Encrypt `.well-known/acme-challenge/` exemption on port 80, security headers, 16 MiB body cap, unbuffered SSE for `/api/support/events`, loopback upstream `127.0.0.1:3100`, and isolated log files so unrelated vhosts are untouched.
- **Image Build Cleanup (`deploy/runtime/cleanup.sh`)**:
  - Extended temporary build-context directory retention cleanup pattern to `build-v2[45]\.[A-Za-z0-9]{8}` while retaining symlink, mount-point, ownership, 7-day minimum age, and lock guards.

## 2. Verification Summary (What Ran & Passed Locally)

- **Schema & Database**: PostgreSQL schema **v7** (20 relational tables + `a2u_schema_migrations`) verified connected via Cloud SQL dev pool; `/api/health`, `/api/ready`, `/`, and unauthenticated `POST /api/http-proxy` (`401`) verified against the live running server on port `3000`.
- **Unit & Security Regression Suite (`node --experimental-transform-types --test ...`)**: **45/45 subtests PASS** across `runner-bridge`, `workspace-identity`, `code-policy`, `paid-code-entitlement`, `paid-payment-events`, `invoice-recipe`, `free-recipe-quota`, `personal-ai`, `plan-code-quota`, `canvas-navigation`, `editor-history`, `execution-history`, `runtime-heartbeat`, `ssrf-and-csrf`, plus `tests/code-policy.test.mjs` ambient SQL env isolation.
- **Shell & Sandbox Network Checks**:
  - `bash -n` on all scripts in `deploy/scripts/*.sh`, `deploy/runtime/*.sh`, `deploy/local-sandbox/*.sh`, `tests/runtime-podman.integration.sh`: **PASS**.
  - `bash tests/runtime-shell.test.sh` (runtime env validation, lock isolation, candidate/rollback domain migration, safe cleanup): **PASS**.
  - `python3 tests/local-sandbox-network.test.py`: **PASS (2/2)**.
  - `node --check execution-runner/server.mjs` and `execution-runner/execute.mjs`: **PASS**.
- **TypeScript & Frontend Build**: `npm run lint` (`tsc --noEmit`) and `npm run build` (`vite build`): **PASS**.

## 3. Environment Boundaries & Manual VPS Rollout Notes

- **Not Executed in This Sandbox**: No Git remote push (`origin`), no container daemon (`docker`/`podman`), no Playwright browser binaries, and no SSH connection to the AlmaLinux 8.10 production VPS exist in this sandbox. Full container (`image`, `podman-lifecycle`, `local-sandbox`) and PostgreSQL CI integration jobs should run via GitHub Actions on a clean push and be verified on a disposable staging host before live production promotion.
- **VPS Operator Rollout Order (`/opt/a2u`)**:
  1. Run preflight & Restic encrypted backup before any change: `sudo bash deploy/runtime/backup-verified.sh`.
  2. Install reviewed Apache vhost `deploy/apache/a2u-node.cloud.conf.example` into `/etc/httpd/conf.d/` only after confirming TLS certs and `httpd -t`.
  3. Set `.env` canonical origin `A2U_SITE_ORIGIN=https://a2u-node.cloud` (matching Google OAuth redirect URIs). Keep `A2U_ENABLE_LIVE_PAYMENT_AUTOMATION=false` and `A2U_LOCAL_SANDBOX_ENABLED=false` unless separately reviewed and approved.
  4. Apply release via `sudo bash deploy/runtime/upgrade.sh --candidate <FULL_SHA> --apply --approve-schema-v7-image-only` (and verify `/api/ready` reports `schemaVersion: 7`).
