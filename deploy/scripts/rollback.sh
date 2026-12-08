#!/usr/bin/env bash
# ==============================================================================
# A2U Instant Image Rollback Script
# Usage: bash deploy/scripts/rollback.sh [target-image-tag]
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${APP_DIR}/deploy/podman-compose.yml"
ENV_FILE="${APP_DIR}/.env"
STATE_FILE="${APP_DIR}/backups/last-good-release.txt"

TARGET_TAG="${1:-}"
if [[ -z "${TARGET_TAG}" && -f "${STATE_FILE}" ]]; then
  TARGET_TAG="$(cat "${STATE_FILE}")"
fi

if [[ -z "${TARGET_TAG}" ]]; then
  echo "ERROR: Provide an image tag to roll back to (e.g., bash deploy/scripts/rollback.sh v1.0.0)."
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

A2U_PORT="${A2U_PORT:-3100}"
if command -v podman >/dev/null 2>&1; then
  COMPOSE_CMD=(podman-compose -f "${COMPOSE_FILE}")
else
  COMPOSE_CMD=(docker compose -f "${COMPOSE_FILE}")
fi

echo "Rolling back A2U services to image tag: ${TARGET_TAG}..."
export A2U_IMAGE_TAG="${TARGET_TAG}"
"${COMPOSE_CMD[@]}" up -d --no-deps a2u-app a2u-worker a2u-scheduler

for i in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:${A2U_PORT}/api/health" >/dev/null 2>&1; then
    echo "Rollback verified! A2U is healthy on tag ${TARGET_TAG}."
    exit 0
  fi
  sleep 2
done

echo "ERROR: A2U did not respond healthy after rollback to ${TARGET_TAG}."
exit 1
