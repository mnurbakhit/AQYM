#!/usr/bin/env bash
set -euo pipefail
umask 077
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$APP_DIR"
mode="${A2U_DEPLOY_MODE:-compatibility}"
case "${1:-}" in
 --preflight|--dry-run) exec bash deploy/scripts/preflight.sh "$mode";;
 "") ;;
 *) echo "Usage: install.sh [--preflight|--dry-run]"; exit 2;;
esac
bash deploy/scripts/preflight.sh "$mode"
# Fixed names are intentional. Refuse to adopt or overwrite any existing stack.
if podman ps -a --format '{{.Names}}' | grep -Eq '^a2u-(app|postgres|worker|scheduler|redis|runner)$' ||
   podman network ls --format '{{.Name}}' | grep -qx a2u-net ||
   podman volume ls --format '{{.Name}}' | grep -Eq '^a2u-(postgres-data|app-data|app-logs|redis-data)$' ||
   [[ -n "$(ss -H -ltn 'sport = :3100')" ]]; then
  echo "STOP: Existing A2U resource or port collision. No existing resource was changed."; exit 1
fi
if [[ -e .env || -e .a2u-db-admin.env ]]; then
  echo "STOP: .env exists. Preserve it; inspect previous install before retrying."; exit 1
fi
tmp="$(mktemp "$APP_DIR/.env.new.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
cp .env.example "$tmp"
setval() { sed -i "s|^$1=.*|$1=$2|" "$tmp"; }
setval A2U_DB_PASSWORD "$(openssl rand -hex 24)"
setval A2U_ENCRYPTION_KEY "$(openssl rand -hex 32)"
setval SESSION_SECRET "$(openssl rand -hex 32)"
setval ADMIN_BOOTSTRAP_TOKEN "$(openssl rand -hex 24)"
setval A2U_BACKUP_PASSPHRASE "$(openssl rand -hex 32)"
setval A2U_DEPLOY_MODE "$mode"
setval A2U_IMAGE_TAG "git-$(git rev-parse --short=12 HEAD)"
setval A2U_SOURCE_COMMIT "$(git rev-parse HEAD)"
mv "$tmp" .env
printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .a2u-db-admin.env
chmod 600 .a2u-db-admin.env
mkdir -p backups logs
chmod 700 backups logs
source deploy/scripts/common.sh
podman build -t "localhost/a2u-platform:$A2U_IMAGE_TAG" -f deploy/Containerfile .
# Start only the database and API, never background jobs or a local runner automatically.
"${COMPOSE[@]}" up -d a2u-postgres
bash deploy/scripts/migrate.sh
"${COMPOSE[@]}" up -d --no-build a2u-app
verify_ready
echo "Private staging API ready. Keep public access and workers disabled until reviewed."
echo "Secrets preserved in $ENV_FILE; back them up securely outside this VPS."
