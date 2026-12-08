#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
[[ "${1:-}" == --test && "${2:-}" =~ ^([0-9a-f]{8,64}|latest)$ && $# == 2 ]] || {
  echo "Usage: restore.sh --test <snapshot-id|latest>. Live restore is prohibited."; exit 2;
}
command -v restic >/dev/null
export RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-$APP_DIR/backups/restic}"
export RESTIC_PASSWORD="${RESTIC_PASSWORD:-${A2U_BACKUP_PASSPHRASE:?Set backup passphrase}}"
work="$(mktemp -d "$APP_DIR/backups/restore-test.XXXXXXXX")"
name="a2u-restore-test-$(openssl rand -hex 6)"
created=false
cleanup() {
  if [[ "$created" == true ]]; then podman rm -f -v "$name" >/dev/null || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
restic restore "$2" --host a2u --tag a2u --target "$work"
mapfile -t dumps < <(find "$work" -type f -name postgres.dump)
[[ "${#dumps[@]}" == 1 ]] || { echo "Expected exactly one database dump."; exit 1; }
dir="$(dirname "${dumps[0]}")"
(cd "$dir"; sha256sum -c SHA256SUMS)
# Fresh isolated temporary container; no production database, host ports or shared data.
podman run -d --pull=never --name "$name" --network none \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 32)" -e POSTGRES_DB=a2u_restore \
  docker.io/library/postgres:17-alpine >/dev/null
created=true
for ((i=0;i<60;i++)); do
  if podman exec "$name" pg_isready -U postgres -d a2u_restore >/dev/null 2>&1; then break; fi
  sleep 1
done
podman exec "$name" pg_isready -U postgres -d a2u_restore >/dev/null
podman exec -i "$name" pg_restore --exit-on-error --no-owner --no-acl -U postgres -d a2u_restore < "$dir/postgres.dump"
podman exec "$name" psql -v ON_ERROR_STOP=1 -U postgres -d a2u_restore -c \
  "SELECT (SELECT count(*) FROM a2u_users) AS users,(SELECT count(*) FROM a2u_workflows) AS workflows,(SELECT count(*) FROM a2u_credentials) AS credentials;"
echo "Isolated database restore passed. Original credentials and application startup still require separate recovery validation."
