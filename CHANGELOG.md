# A2U Changelog

## v2.5.0 — Unified Professional Production Edition
- Merged unified v2.4.x workspace, queue management, AI usage/personal AI engine, professional workflow editor, runtime heartbeat monitoring, and persistent background worker architecture under PostgreSQL schema **v7**.
- Hardened SSRF defense in `serverSsrf.ts` with pre-resolved IP DNS pinning via custom HTTP/HTTPS `lookup`, full 8-hextet IPv6 parsing (blocking WHATWG-normalized `::ffff:7f00:1`, NAT64 `64:ff9b::`, and 6to4 private targets), cross-origin redirect header stripping, `301`/`302`/`303` POST-to-GET downgrade, and streaming response byte limits.
- Unified custom billing host SSRF checks (`serverBillingCredentials.ts`) and routed `providerJson` HTTP calls (`serverPaymentHttp.ts`) through `safeOutboundFetch`.
- Enforced `requireAuth` on `POST /api/http-proxy` and hardened `hasValidCsrfCheck` against mismatched `Origin` headers.
- Fixed stale editor runtime and paid-plan error toasts persisting or re-appearing when exiting the workflow editor or switching workflows (`src/utils/runNotice.ts`, `src/App.tsx`).
- Added canonical production Apache vhost template (`deploy/apache/a2u-node.cloud.conf.example`) for `https://a2u-node.cloud`, updated `.env.example`, and extended `deploy/runtime/cleanup.sh` build-directory retention pattern for v2.5 builds.
- Added automated regression tests in `tests/ssrf-and-csrf.test.mjs` and documented release status in `DEVELOPMENT_STATUS.md`, `README.md`, `ARCHITECTURE.md`, and `SECURITY.md`.

## v2.4.x — Runtime & Editor Progression
- **v2.4.7**: Professional editor undo/redo history, minimap/search navigation, lazy-loaded same-origin Monaco editor, execution history UTC sorting & infrastructure error classification.
- **v2.4.4–v2.4.6**: Execution queue management UI, worker lease fencing, mTLS paid runner support, seccomp/network-none local sandbox broker, runtime heartbeat checks, and zero-downtime-style Podman upgrade/rollback scripts.
- **v2.4.1–v2.4.3**: Personal AI key engine (AES-256-GCM), server-enforced plan JS quotas, built-in Invoice Aging Report free server recipe, and AI usage telemetry.

## v2.1 — Self-Hosted & WASM Staging Candidate
- PostgreSQL schema v5 relational migration, least-privilege `a2u_app` role, native auth + optional Google OIDC/Firebase, QuickJS-WASM runner bridge, and Restic backup/restore scripts.
