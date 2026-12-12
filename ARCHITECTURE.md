# A2U Architecture (Schema v7)

## 1. PostgreSQL Persistence & Least-Privilege Roles
- **Schema v7** is managed in `src/db/schema.ts`, `serverPostgres.ts`, and `serverMigrate.ts` with versioned migration tracking in `a2u_schema_migrations`.
- **20 Relational Tables** cover users, sessions, workspaces, workflows, nodes, edges, credentials, executions, execution steps, schedules, webhook events, billing orders, usage counters, AI usage & personal AI credentials, support messages, platform settings, audit logs, payment connections, and runtime heartbeats.
- **Database Role Split** (`deploy/postgres/10-init.sh`):
  - `a2u_db_admin`: Used exclusively by the one-shot migration step (`serverMigrate.ts`).
  - `a2u_app`: Least-privilege CRUD role (`NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole`) used by `a2u-app`, `a2u-worker`, and `a2u-scheduler`.

## 2. Durable Job Queue, Fencing & Scheduling
- Jobs live in PostgreSQL (`a2u_job_queue` / queue tables managed by `serverQueue.ts`). No external Redis dependency is required.
- Every worker claim attaches a monotonically increasing **fencing token** (`lease_token`); lease extensions, completions, and failure transitions validate both `worker_id` and `lease_token` inside transactions so stale workers cannot overwrite reclaimed jobs.
- Scheduled dispatches (`deploy/scheduler.ts`) and verified webhook/payment triggers enqueue atomically in the same PostgreSQL transaction as schedule cursor advancement or payment idempotency records.
- Timed-out executions propagate `AbortController` signals down to HTTP requests and isolate runners.

## 3. Code Execution Isolation
- Browser-side arbitrary JavaScript `eval`/`new Function` execution is disabled.
- **Dedicated QuickJS-WASM Runner (`execution-runner/`)**: Isolated Node + QuickJS-WASM HTTP bridge (`serverRunner.ts`, `serverPaidRunner.ts`) with heap/timeout limits and optional mutual TLS for paid isolated runners.
- **Local Sandbox (`local-sandbox/`)**: `network=none`, `--ipc=private`, read-only filesystem, seccomp/C worker + Unix domain socket broker (`serverLocalSandbox.ts`), disabled by default unless explicitly approved on host (`A2U_LOCAL_SANDBOX_ENABLED=true` & `A2U_LOCAL_SANDBOX_APPROVED=true`).
- Fixed free-tier server recipes (e.g., Invoice Aging Report) execute strictly server-side with bounded quotas (`serverInvoiceRecipe.ts`, `serverFreeRecipeQuota.ts`).

## 4. Production Runtime & Edge Proxy
- Target VPS layout at `/opt/a2u` runs rootful Podman (`a2u-app`, `a2u-postgres`, `a2u-worker`, `a2u-scheduler`) listening on `127.0.0.1:3100`.
- Apache reverse proxy (`deploy/apache/a2u-node.cloud.conf.example`) terminates TLS for `https://a2u-node.cloud`, redirects `www.a2u-node.cloud` to apex, forwards `Host`/`X-Forwarded-Proto`, and keeps SSE streaming unbuffered for `/api/support/events`.
