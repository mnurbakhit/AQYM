#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
[[ -f .a2u-db-admin.env ]] || { echo "Missing separate database admin configuration; stop."; exit 1; }
[[ "${A2U_DB_USER:-}" == a2u_app && "${A2U_DB_NAME:-}" == a2u ]] || { echo "Unsupported deployment database identity"; exit 1; }
# Explicit administrative migration, only when API/workers are stopped.
if podman ps --format '{{.Names}}' | grep -Eq '^a2u-(app|worker|scheduler)$'; then
  echo "Stop A2U application services before migration."; exit 1
fi
for ((i=0;i<90;i++)); do
  if podman exec a2u-postgres pg_isready -h 127.0.0.1 -U a2u_db_admin -d a2u >/dev/null 2>&1; then break; fi
  sleep 1
done
podman exec a2u-postgres pg_isready -h 127.0.0.1 -U a2u_db_admin -d a2u >/dev/null
(
  set -a
  source .a2u-db-admin.env
  set +a
  [[ "${POSTGRES_PASSWORD:-}" =~ ^[0-9a-f]{48}$ ]] || { echo "Unexpected database admin secret format"; exit 1; }
  export DATABASE_URL="postgresql://a2u_db_admin:$POSTGRES_PASSWORD@a2u-postgres:5432/a2u"
  podman run --rm --network a2u-net --cap-drop ALL --security-opt no-new-privileges \
    --env DATABASE_URL --env A2U_DB_USER --env A2U_ENCRYPTION_KEY --env A2U_ENCRYPTION_KEY_VERSION \
    --env SESSION_SECRET --env NODE_ENV=production \
    "localhost/a2u-platform:$A2U_IMAGE_TAG" node --experimental-transform-types serverMigrate.ts
)
