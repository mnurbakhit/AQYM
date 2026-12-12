# A2U Security Model & Controls

## 1. Secrets & Credential Encryption
- All sensitive workflow credentials, personal AI keys, and admin-managed payment/OAuth secrets are encrypted at rest using **AES-256-GCM** (`serverCrypto.ts`) keyed by `A2U_ENCRYPTION_KEY`.
- Production startup fails fast when `A2U_ENCRYPTION_KEY` or `SESSION_SECRET` is missing or weak; temporary production keys are never generated.

## 2. Authentication, Sessions & Access Control
- Sessions are backed by PostgreSQL (`a2u_sessions`) with `HttpOnly`, `SameSite=Lax`, `Secure` (under HTTPS) cookies and explicit revocation on sign-out.
- Public registration always assigns standard member privileges and cannot grant `super_admin`.
- Sensitive endpoints (`POST /api/http-proxy`, workspace CRUD, credentials, AI builder, admin controls) enforce authenticated sessions (`requireAuth`) and role checks (`requireSuperAdmin`).

## 3. Cross-Site Request Forgery (CSRF) Defense
- State-changing requests verify Origin headers via `hasValidCsrfCheck` (`server.ts`):
  - When `Origin` is present, it must match an explicitly configured application origin (`A2U_SITE_ORIGIN`, `A2U_PERSONAL_AI_ORIGIN`, `APP_URL`, or request `Host` when no static origin is configured). Mismatched origins are rejected even if custom headers are attached.
  - When `Origin` is absent on same-site non-browser or tightly constrained fetches, explicit `X-Requested-With` validation still applies.

## 4. Outbound SSRF Protection & Redirect Hardening
- `serverSsrf.ts` applies multi-layer SSRF protection across workflow HTTP requests (`POST /api/http-proxy`), billing endpoint validation (`serverBillingCredentials.ts`), and provider calls (`serverPaymentHttp.ts`):
  - Rejects non-HTTP(S) schemes, embedded credentials, `.localhost`/`.local`/`.internal`, cloud metadata endpoints, integer/hex/octal hosts, private/CGNAT IPv4 (`100.64.0.0/10`), and parsed IPv6 private/mapped/NAT64/6to4 ranges (including WHATWG-normalized `::ffff:7f00:1`).
  - Pins resolved public IP addresses directly into `node:http` / `node:https` socket lookups to prevent DNS rebinding while preserving HTTPS SNI hostnames.
  - Strips `Authorization`, `Cookie`, `Proxy-Authorization`, and API token headers across cross-origin redirects, downgrades `301`/`302`/`303` POST redirects to GET, bounds redirect hops, and enforces a streaming response byte cap (`SsrfBlockedError`).

## 5. Runtime Isolation & Operational Guardrails
- `local-sandbox` and `execution-runner` remain disabled (`false`) by default until an administrator explicitly provisions the isolated runner and sets opt-in approvals in `.env`.
- Live payment automation (`A2U_ENABLE_LIVE_PAYMENT_AUTOMATION`) defaults to `false` and payment webhook secrets/custom URLs validate strictly server-side.
