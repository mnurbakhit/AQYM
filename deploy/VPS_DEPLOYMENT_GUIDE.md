# A2U v2.5.0 — Self-Hosted VPS Deployment & Operations Guide

Target host baseline: **AlmaLinux 8.10**, rootful **Podman** (cgroup v1 compatible), **PostgreSQL 17** (schema **v7**), **Apache (`httpd`) TLS reverse proxy**, **Restic** backups, installation directory **`/opt/a2u`**, upstream loopback port **`3100`**.

> Do not alter unrelated Apache virtual hosts, system firewall rules not scoped to A2U, host kernel/GRUB boot flags, or production databases without a verified Restic backup first.

## 1. Domain & Apache Reverse Proxy (`https://a2u-node.cloud`)

An isolated Apache virtual host template is provided at `deploy/apache/a2u-node.cloud.conf.example`:
- Port `80` serves `/.well-known/acme-challenge/` locally and redirects all other traffic (`301`) to `https://a2u-node.cloud/`.
- `https://www.a2u-node.cloud` permanently redirects (`301`) to `https://a2u-node.cloud/`.
- `https://a2u-node.cloud` enforces TLS 1.2+, HSTS/security headers, 16 MiB request cap, unbuffered SSE on `/api/support/events`, and proxies to `http://127.0.0.1:3100`.

Before installing:
1. Ensure TLS certificates exist for `a2u-node.cloud` and `www.a2u-node.cloud`.
2. Copy the template to `/etc/httpd/conf.d/a2u-node.cloud.conf` without touching any other vhost files.
3. Validate with `sudo httpd -t` before reloading Apache (`sudo systemctl reload httpd`).

## 2. Environment Configuration (`.env`)

Copy `.env.example` to `/opt/a2u/.env` and set persistent secrets:
- `A2U_SITE_ORIGIN=https://a2u-node.cloud`
- `APP_URL=https://a2u-node.cloud`
- `A2U_ENCRYPTION_KEY=<64-hex-chars>` (preserve existing production key; never rotate blindly without re-encrypting)
- `SESSION_SECRET=<64-hex-chars>`
- Keep `A2U_LOCAL_SANDBOX_ENABLED=false`, `A2U_LOCAL_SANDBOX_APPROVED=false`, and `A2U_ENABLE_LIVE_PAYMENT_AUTOMATION=false` unless separately reviewed and approved.

## 3. Preflight & Fresh Installation (Staging First)

Test on a disposable staging host before touching production:
```sh
git clone --branch main https://github.com/mnurbakhit/AQYM.git /opt/a2u
cd /opt/a2u
sudo bash deploy/scripts/preflight.sh compatibility
sudo bash deploy/scripts/install.sh
sudo bash deploy/scripts/verify.sh
```

Fixed container/network names: `a2u-app`, `a2u-postgres`, `a2u-worker`, `a2u-scheduler`, `a2u-net` (bound to `127.0.0.1:3100`).
`deploy/postgres/10-init.sh` enforces strict DB privilege separation (`a2u_db_admin` for migrations only; non-superuser `a2u_app` for runtime services).

## 4. Runtime Lifecycle, Verified Backup, Upgrade & Rollback

- **Verified Restic Backup** (always run before upgrades):
  ```sh
  sudo bash deploy/runtime/backup-verified.sh
  ```
- **Schema v7 Safe Upgrade** (candidate must be a reviewed, fetched full commit SHA):
  ```sh
  sudo bash deploy/runtime/upgrade.sh --candidate <FULL_COMMIT_SHA> --apply --approve-schema-v7-image-only
  ```
- **Rollback to Last Good Image** (same-schema v7 rollback):
  ```sh
  sudo bash deploy/runtime/rollback.sh --last-image
  ```
- **Safe Build Cleanup** (retains last 7 days, active release/backup paths, images, and volumes):
  ```sh
  sudo bash deploy/runtime/cleanup.sh --dry-run
  sudo bash deploy/runtime/cleanup.sh --apply
  ```
- **Health & Readiness Check**:
  ```sh
  curl -fsS http://127.0.0.1:3100/api/health
  curl -fsS http://127.0.0.1:3100/api/ready
  ```
  Verify `ready: true`, `postgresConnected: true`, and `schemaVersion: 7`.

## 5. Runtime Service Units

Systemd templates live under `deploy/runtime/` (`a2u-runtime.service`, `a2u-runtime-check.service`, `a2u-runtime-check.timer`). Install and enable only after verifying clean manual startup via `deploy/scripts/verify.sh` and `/api/ready`.
