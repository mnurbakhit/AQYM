#!/usr/bin/env bash
# All lifecycle commands operate on this checkout, with a single rootful Podman identity.
set -euo pipefail
umask 077
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$APP_DIR"
ENV_FILE="$APP_DIR/.env"
[[ "$(id -u)" == 0 ]] || { echo "Run as the deployment's rootful Podman user (root)."; exit 1; }
[[ -f "$ENV_FILE" ]] || { echo "Missing .env"; exit 1; }
# .env is trusted local administrator-controlled configuration and must be shell-compatible.
set -a
source "$ENV_FILE"
set +a
MODE="${A2U_DEPLOY_MODE:-compatibility}"
COMPOSE=(podman-compose --env-file "$ENV_FILE" -f "$APP_DIR/deploy/podman-compose.yml")
case "$MODE" in
 compatibility) ;;
 hardened) COMPOSE+=(-f "$APP_DIR/deploy/compose.hardened.yml");;
 *) echo "Invalid A2U_DEPLOY_MODE"; exit 2;;
esac
A2U_PORT="${A2U_PORT:-3100}"
[[ "$A2U_PORT" == 3100 ]] || { echo "This release supports localhost port 3100 only."; exit 1; }
verify_ready() {
  local body
  for ((i=0;i<90;i++)); do
    if body="$(curl -fsS --max-time 5 http://127.0.0.1:3100/api/ready 2>/dev/null)" &&
      printf '%s' "$body" | grep -Eq '"storageBackend"[[:space:]]*:[[:space:]]*"postgresql"' &&
      printf '%s' "$body" | grep -Eq '"postgresConnected"[[:space:]]*:[[:space:]]*true' &&
      printf '%s' "$body" | grep -Eq '"migrationReady"[[:space:]]*:[[:space:]]*true' &&
      printf '%s' "$body" | grep -Eq '"secretsReady"[[:space:]]*:[[:space:]]*true'; then
        printf '%s\n' "$body"; return 0
    fi
    sleep 2
  done
  echo "A2U PostgreSQL readiness failed." >&2
  return 1
}
