#!/usr/bin/env bash
# ==============================================================================
# A2U AI Workflow Automation Platform — Production VPS Installer
# Target: AlmaLinux 8.10 + Podman 4.9+ (or Docker) + Apache 2.4 Reverse Proxy
# Safety: Operates strictly inside /opt/a2u (or current clone dir) & a2u-net.
#         NEVER touches existing GORGAS, SmartPro ERP, HURD, MystoBox services.
# Usage:  bash deploy/scripts/install.sh
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${APP_DIR}/deploy/podman-compose.yml"
ENV_FILE="${APP_DIR}/.env"
A2U_PORT="${A2U_PORT:-3100}"

echo "======================================================================"
echo "  A2U AI Workflow Automation Platform — Isolated VPS Installer"
echo "  Directory: ${APP_DIR}"
echo "  Port (localhost only): 127.0.0.1:${A2U_PORT}"
echo "======================================================================"

# Detect container runtime (prefer Podman on AlmaLinux 8.10, fallback to Docker)
RUNTIME=""
COMPOSE_CMD=()
if command -v podman >/dev/null 2>&1; then
  RUNTIME="podman"
  if command -v podman-compose >/dev/null 2>&1; then
    COMPOSE_CMD=(podman-compose -f "${COMPOSE_FILE}")
  elif podman compose version >/dev/null 2>&1; then
    COMPOSE_CMD=(podman compose -f "${COMPOSE_FILE}")
  else
    echo "ERROR: podman is installed, but podman-compose is missing."
    echo "Install it via: sudo pip3 install podman-compose  (or sudo dnf install podman-compose)"
    exit 1
  fi
elif command -v docker >/dev/null 2>&1; then
  RUNTIME="docker"
  if docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD=(docker compose -f "${COMPOSE_FILE}")
  else
    echo "ERROR: docker compose plugin is required."
    exit 1
  fi
else
  echo "ERROR: Neither podman nor docker found on this host."
  exit 1
fi

echo "[1/6] Container runtime detected: ${RUNTIME} (${COMPOSE_CMD[*]})"

# Verify port 3100 is not in use by another unrelated service
if command -v ss >/dev/null 2>&1; then
  if ss -tln | grep -qE "[:.]${A2U_PORT}\b"; then
    echo "WARNING: Port ${A2U_PORT} is currently listening. If this is an existing A2U container, continuing safely..."
  fi
fi

# Generate strong secrets into .env if not already present
gen_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$1"
  else
    head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[2/6] Creating hardened .env from .env.example with unique random secrets..."
  cp "${APP_DIR}/.env.example" "${ENV_FILE}"
  DB_PASS="$(gen_hex 24)"
  REDIS_PASS="$(gen_hex 24)"
  ENC_KEY="$(gen_hex 32)"
  SESS_SECRET="$(gen_hex 32)"
  ADMIN_BOOT_TOKEN="$(gen_hex 24)"
  cat >>"${ENV_FILE}" <<EOF

# === Auto-generated A2U VPS Production Secrets ($(date -u +%Y-%m-%dT%H:%M:%SZ)) ===
PORT=${A2U_PORT}
A2U_PORT=${A2U_PORT}
A2U_STRICT_SECURITY_HEADERS=true
A2U_REQUIRE_POSTGRES=true
A2U_DB_NAME=a2u
A2U_DB_USER=a2u_app
A2U_DB_PASSWORD=${DB_PASS}
A2U_REDIS_PASSWORD=${REDIS_PASS}
SESSION_SECRET=${SESS_SECRET}
A2U_ENCRYPTION_KEY=${ENC_KEY}
A2U_ENCRYPTION_KEY_VERSION=v1
A2U_ENABLE_LIVE_PAYMENT_AUTOMATION=false
ADMIN_BOOTSTRAP_TOKEN=${ADMIN_BOOT_TOKEN}
A2U_IMAGE_TAG=v1.0.0
EOF
  chmod 600 "${ENV_FILE}"
  echo "  -> Created ${ENV_FILE} (permissions 600)."
  echo "  -> Edit ${ENV_FILE} to add GEMINI_API_KEY / GROQ_API_KEY / OPENROUTER_API_KEY / A2U_SITE_ORIGIN."
else
  echo "[2/6] Existing ${ENV_FILE} preserved (permissions enforced to 600)."
  chmod 600 "${ENV_FILE}"
fi

mkdir -p "${APP_DIR}/backups" "${APP_DIR}/logs"
chmod 750 "${APP_DIR}/backups" "${APP_DIR}/logs"

# Export .env for compose variable substitution
set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

IMAGE_TAG="${A2U_IMAGE_TAG:-latest}"
echo "[3/6] Building isolated A2U container image (a2u-platform:${IMAGE_TAG})..."
"${RUNTIME}" build -t "a2u-platform:${IMAGE_TAG}" -t "a2u-platform:latest" -f "${APP_DIR}/deploy/Containerfile" "${APP_DIR}"

echo "[4/6] Starting isolated A2U stack on private network a2u-net..."
"${COMPOSE_CMD[@]}" up -d

echo "[5/6] Waiting for A2U health endpoint (http://127.0.0.1:${A2U_PORT}/api/health)..."
HEALTH_OK=0
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${A2U_PORT}/api/health" >/dev/null 2>&1; then
    HEALTH_OK=1
    break
  fi
  sleep 2
done

if [[ "${HEALTH_OK}" -ne 1 ]]; then
  echo "ERROR: A2U did not pass health check on 127.0.0.1:${A2U_PORT}/api/health"
  "${COMPOSE_CMD[@]}" logs --tail=60 || true
  exit 1
fi

echo "[6/6] Verification complete!"
curl -fsS "http://127.0.0.1:${A2U_PORT}/api/health"
echo ""
echo "======================================================================"
echo "  A2U is running cleanly on http://127.0.0.1:${A2U_PORT}"
echo "  Next step: Copy deploy/apache/a2u-staging.conf.example to"
echo "  /etc/httpd/conf.d/a2u.conf, run 'sudo apachectl configtest',"
echo "  and reload Apache with 'sudo systemctl reload httpd'."
echo "======================================================================"
