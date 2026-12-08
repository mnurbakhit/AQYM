#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
verify_ready
podman ps --format '{{.Names}} {{.Status}}' | grep '^a2u-' || true
podman exec a2u-postgres pg_isready -U "${A2U_DB_USER:-a2u_app}" -d "${A2U_DB_NAME:-a2u}"
podman port a2u-app 3100/tcp | grep -qx '127.0.0.1:3100'
echo "API and PostgreSQL reachable; this does not validate job execution or isolation."
