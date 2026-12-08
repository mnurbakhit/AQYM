#!/usr/bin/env bash
# ==============================================================================
# A2U Production Safe Update Script (with Pre-Update Backup & Auto-Rollback)
# Usage: bash deploy/scripts/update.sh
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${APP_DIR}/deploy/podman-compose.yml"
ENV_FILE="${APP_DIR}/.env"
STATE_FILE="${APP_DIR}/backups/last-good-release.txt"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: ${ENV_FILE} not found. Run deploy/scripts/install.sh first."
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

A2U_PORT="${A2U_PORT:-3100}"
PREV_TAG="${A2U_IMAGE_TAG:-latest}"
NEW_TAG="release-$(date +%Y%m%d-%H%M%S)"

if command -v podman >/dev/null 2>&1; then
  RUNTIME="podman"
  COMPOSE_CMD=(podman-compose -f "${COMPOSE_FILE}")
else
  RUNTIME="docker"
  COMPOSE_CMD=(docker compose -f "${COMPOSE_FILE}")
fi

echo "[1/5] Running mandatory pre-update backup..."
bash "${SCRIPT_DIR}/backup.sh"

echo "${PREV_TAG}" > "${STATE_FILE}"

echo "[2/5] Pulling latest code from Git repository..."
git -C "${APP_DIR}" pull --ff-only

echo "[3/5] Building version-tagged image a2u-platform:${NEW_TAG}..."
"${RUNTIME}" build -t "a2u-platform:${NEW_TAG}" -t "a2u-platform:latest" -f "${APP_DIR}/deploy/Containerfile" "${APP_DIR}"

echo "[4/5] Rolling restart of A2U app, worker, and scheduler..."
export A2U_IMAGE_TAG="${NEW_TAG}"
"${COMPOSE_CMD[@]}" up -d --no-deps a2u-app a2u-worker a2u-scheduler

echo "[5/5] Verifying health endpoint..."
HEALTH_OK=0
for i in $(seq 1 25); do
  if curl -fsS "http://127.0.0.1:${A2U_PORT}/api/health" >/dev/null 2>&1; then
    HEALTH_OK=1
    break
  fi
  sleep 2
done

if [[ "${HEALTH_OK}" -ne 1 ]]; then
  echo "ERROR: Health check failed for ${NEW_TAG}. Triggering automatic rollback to ${PREV_TAG}..."
  bash "${SCRIPT_DIR}/rollback.sh" "${PREV_TAG}"
  exit 1
fi

# Persist verified release tag in .env
if grep -q '^A2U_IMAGE_TAG=' "${ENV_FILE}"; then
  sed -i.bak "s/^A2U_IMAGE_TAG=.*/A2U_IMAGE_TAG=${NEW_TAG}/" "${ENV_FILE}" && rm -f "${ENV_FILE}.bak"
else
  echo "A2U_IMAGE_TAG=${NEW_TAG}" >> "${ENV_FILE}"
fi

echo "Update succeeded! Active image tag: ${NEW_TAG}"
