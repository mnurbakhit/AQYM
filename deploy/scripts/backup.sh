#!/usr/bin/env bash
# ==============================================================================
# A2U Encrypted Backup Script (PostgreSQL 17 + Redis + App Data + .env)
# Retention: 7 daily, 4 weekly, 3 monthly archives (encrypted via OpenSSL AES-256)
# Usage: bash deploy/scripts/backup.sh
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${APP_DIR}/.env"
BACKUP_ROOT="${A2U_BACKUP_DIR:-${APP_DIR}/backups}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
WORK_DIR="${BACKUP_ROOT}/tmp-${STAMP}"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: ${ENV_FILE} not found."
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

RUNTIME="podman"
command -v podman >/dev/null 2>&1 || RUNTIME="docker"

mkdir -p "${BACKUP_ROOT}/daily" "${BACKUP_ROOT}/weekly" "${BACKUP_ROOT}/monthly" "${WORK_DIR}"
chmod 700 "${BACKUP_ROOT}" "${WORK_DIR}"

cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

echo "[1/4] Dumping A2U PostgreSQL 17 database..."
if "${RUNTIME}" ps --format '{{.Names}}' | grep -q '^a2u-postgres$'; then
  "${RUNTIME}" exec a2u-postgres pg_dump -U "${A2U_DB_USER:-a2u_app}" -d "${A2U_DB_NAME:-a2u}" -Fc > "${WORK_DIR}/postgres.dump"
else
  echo "WARN: a2u-postgres container not running; skipping SQL dump."
fi

echo "[2/4] Triggering Redis snapshot & archiving A2U app data..."
if "${RUNTIME}" ps --format '{{.Names}}' | grep -q '^a2u-redis$'; then
  "${RUNTIME}" exec a2u-redis redis-cli -a "${A2U_REDIS_PASSWORD}" BGSAVE >/dev/null 2>&1 || true
fi

if "${RUNTIME}" ps --format '{{.Names}}' | grep -q '^a2u-app$'; then
  "${RUNTIME}" exec a2u-app tar -czf - -C /app .flowcraft-data > "${WORK_DIR}/app-data.tar.gz"
elif [[ -d "${APP_DIR}/.flowcraft-data" ]]; then
  tar -czf "${WORK_DIR}/app-data.tar.gz" -C "${APP_DIR}" .flowcraft-data
fi

cp "${ENV_FILE}" "${WORK_DIR}/env.backup"
chmod 600 "${WORK_DIR}/env.backup"

echo "[3/4] Creating encrypted backup archive (AES-256-CBC PBKDF2)..."
PASSPHRASE="${A2U_BACKUP_PASSPHRASE:-${A2U_ENCRYPTION_KEY:?Set A2U_ENCRYPTION_KEY in .env}}"
ARCHIVE_TAR="${WORK_DIR}/a2u-backup-${STAMP}.tar.gz"
ENCRYPTED_FILE="${BACKUP_ROOT}/daily/a2u-backup-${STAMP}.tar.gz.enc"

tar -czf "${ARCHIVE_TAR}" -C "${WORK_DIR}" $(ls -1 "${WORK_DIR}" | grep -v '\.tar\.gz$' || true) app-data.tar.gz 2>/dev/null || tar -czf "${ARCHIVE_TAR}" -C "${WORK_DIR}" .
openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -in "${ARCHIVE_TAR}" -out "${ENCRYPTED_FILE}" -pass env:PASSPHRASE
chmod 600 "${ENCRYPTED_FILE}"
sha256sum "${ENCRYPTED_FILE}" > "${ENCRYPTED_FILE}.sha256"

# Copy weekly (Sundays) & monthly (1st of month)
if [[ "$(date -u +%u)" == "7" ]]; then
  cp "${ENCRYPTED_FILE}" "${BACKUP_ROOT}/weekly/"
  cp "${ENCRYPTED_FILE}.sha256" "${BACKUP_ROOT}/weekly/"
fi
if [[ "$(date -u +%d)" == "01" ]]; then
  cp "${ENCRYPTED_FILE}" "${BACKUP_ROOT}/monthly/"
  cp "${ENCRYPTED_FILE}.sha256" "${BACKUP_ROOT}/monthly/"
fi

echo "[4/4] Applying retention policy (7 daily / 4 weekly / 3 monthly) & verifying checksum..."
sha256sum -c "${ENCRYPTED_FILE}.sha256"
find "${BACKUP_ROOT}/daily" -name '*.enc*' -mtime +7 -delete
find "${BACKUP_ROOT}/weekly" -name '*.enc*' -mtime +28 -delete
find "${BACKUP_ROOT}/monthly" -name '*.enc*' -mtime +95 -delete

# Optional offsite Restic sync if configured
if [[ -n "${RESTIC_REPOSITORY:-}" ]] && command -v restic >/dev/null 2>&1; then
  restic backup "${ENCRYPTED_FILE}" --tag a2u-backup
fi

echo "Backup completed & verified: ${ENCRYPTED_FILE}"
