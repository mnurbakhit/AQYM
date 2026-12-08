#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
command -v restic >/dev/null || { echo "Restic required; install separately with approval."; exit 1; }
command -v flock >/dev/null || { echo "flock required."; exit 1; }
mkdir -p backups
chmod 700 backups
exec 9>backups/.backup.lock
flock -n 9 || { echo "Another backup is active."; exit 1; }
export RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-$APP_DIR/backups/restic}"
export RESTIC_PASSWORD="${RESTIC_PASSWORD:-${A2U_BACKUP_PASSPHRASE:?Set independent backup passphrase}}"
if [[ "${1:-}" == --init ]]; then
  restic init
  exit 0
fi
[[ $# == 0 ]] || { echo "Usage: backup.sh [--init]"; exit 2; }
restic snapshots >/dev/null
work="$(mktemp -d "$APP_DIR/backups/work.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
podman exec a2u-postgres pg_dump -U "${A2U_DB_USER:-a2u_app}" -d "${A2U_DB_NAME:-a2u}" --format=custom --no-owner --no-acl > "$work/postgres.dump"
[[ -s "$work/postgres.dump" ]]
podman exec -i a2u-postgres pg_restore --list < "$work/postgres.dump" >/dev/null
podman exec a2u-app tar -czf - -C /app .flowcraft-data > "$work/app-data.tar.gz"
cp .env "$work/env.backup"
cp .a2u-db-admin.env "$work/db-admin.env.backup"
chmod 600 "$work/env.backup" "$work/db-admin.env.backup"
tar -czf "$work/deploy.tar.gz" deploy
printf '%s\n' "${A2U_SOURCE_COMMIT:-unknown}" > "$work/source-commit"
printf '%s\n' "${A2U_IMAGE_TAG:-unknown}" > "$work/image-tag"
(cd "$work"; sha256sum postgres.dump app-data.tar.gz env.backup db-admin.env.backup deploy.tar.gz source-commit image-tag > SHA256SUMS)
restic backup --host a2u --tag a2u "$work"
restic check
echo "Authenticated encrypted backup created; keep recovery password separately and test restore."
# Retention is opt-in and only permitted on a dedicated repository.
if [[ "${A2U_BACKUP_RETENTION_ENABLED:-false}" == true ]]; then
  restic forget --host a2u --tag a2u --group-by host,tags --keep-daily 7 --keep-weekly 4 --keep-monthly 3
fi
