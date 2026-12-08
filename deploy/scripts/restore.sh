#!/usr/bin/env bash
# ==============================================================================
# A2U Encrypted Backup Restore Script
# Usage: bash deploy/scripts/restore.sh /opt/a2u/backups/daily/a2u-backup-XXXX.tar.gz.enc
# ==============================================================================
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: bash deploy/scripts/restore.sh <path-to-encrypted-backup.tar.gz.enc>"
  exit 1
fi

BACKUP_FILE="$1"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${APP_DIR}/.env"
WORK_DIR="$(mktemp -d /tmp/a2u-restore-XXXXXX)"

cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

if [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "ERROR: Backup file not found: ${BACKUP_FILE}"
  exit 1
fi

if [[ -f "${BACKUP_FILE}.sha256" ]]; then
  echo "[1/4] Verifying backup SHA-256 integrity..."
  sha256sum -c "${BACKUP_FILE}.sha256"
fi

set -a
# shellcheck disable=SC1090
[[ -f "${ENV_FILE}" ]] && source "${ENV_FILE}"
set +a

PASSPHRASE="${A2U_BACKUP_PASSPHRASE:-${A2U_ENCRYPTION_KEY:?Set A2U_ENCRYPTION_KEY in .env}}"

echo "[2/4] Decrypting archive..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in "${BACKUP_FILE}" -out "${WORK_DIR}/restore.tar.gz" -pass env:PASSPHRASE
tar -xzf "${WORK_DIR}/restore.tar.gz" -C "${WORK_DIR}"

RUNTIME="podman"
command -v podman >/dev/null 2>&1 || RUNTIME="docker"

echo "[3/4] Restoring PostgreSQL 17 database (if present in archive)..."
if [[ -f "${WORK_DIR}/postgres.dump" ]] && "${RUNTIME}" ps --format '{{.Names}}' | grep -q '^a2u-postgres$'; then
  "${RUNTIME}" exec -i a2u-postgres pg_restore -U "${A2U_DB_USER:-a2u_app}" -d "${A2U_DB_NAME:-a2u}" --clean --if-exists < "${WORK_DIR}/postgres.dump"
fi

echo "[4/4] Restoring A2U application data volume..."
if [[ -f "${WORK_DIR}/app-data.tar.gz" ]] && "${RUNTIME}" ps --format '{{.Names}}' | grep -q '^a2u-app$'; then
  "${RUNTIME}" exec -i a2u-app tar -xzf - -C /app < "${WORK_DIR}/app-data.tar.gz"
  "${RUNTIME}" restart a2u-app a2u-worker a2u-scheduler
fi

echo "Restore completed successfully."
