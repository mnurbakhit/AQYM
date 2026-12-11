#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
require_layout
[[ $# == 1 && "$1" == --offline ]] || die "Usage: backup-verified.sh --offline (app and background stopped)"
command -v restic >/dev/null || die "Install and initialize Restic separately"
command -v python3 >/dev/null || die "python3 required"
# Called under the release lock by upgrade; a manual invocation must use lifecycle lock.
if [[ "${A2U_PARENT_LOCK:-}" != 1 ]]; then lock_runtime; fi
! is_running a2u-app || die "Stop app before consistent filesystem backup"
require_no_background
wait_for 30 db_ready || die "Database unavailable"
export RESTIC_REPOSITORY="${RESTIC_REPOSITORY:-$ROOT/backups/restic}"
export RESTIC_PASSWORD="${RESTIC_PASSWORD:-$(env_value A2U_BACKUP_PASSPHRASE "$ENV_FILE")}"
[[ -n "$RESTIC_PASSWORD" ]] || die "Missing backup password"
echo 'BACKUP_PHASE repository_check'
restic snapshots >/dev/null
work="$(mktemp -d "$ROOT/backups/verified.XXXXXXXX")"
restore="$(mktemp -d "$ROOT/backups/rehearsal.XXXXXXXX")"
testname="a2u-restore-test-$(openssl rand -hex 6)"
created=false
cleanup(){ if [[ "$created" == true ]]; then podman rm -f -v "$testname" >/dev/null 2>&1 || true; fi; rm -rf -- "$work" "$restore"; }
trap cleanup EXIT
echo 'BACKUP_PHASE database_dump'
podman exec a2u-postgres pg_dump -U a2u_db_admin -d a2u -Fc --no-owner --no-acl > "$work/postgres.dump"
test -s "$work/postgres.dump"
data="$(podman volume inspect --format '{{.Mountpoint}}' a2u-app-data)"
[[ -d "$data" ]] || die "Cannot locate app data volume"
echo 'BACKUP_PHASE application_archive'
tar -czf "$work/app-data.tar.gz" -C "$data" .
install -m 600 "$ENV_FILE" "$work/env.backup"
install -m 600 "$ROOT/.a2u-db-admin.env" "$work/db-admin.env.backup"
query="SELECT (SELECT count(*) FROM a2u_users),(SELECT count(*) FROM a2u_workflows),(SELECT count(*) FROM a2u_credentials),(SELECT max(version) FROM a2u_schema_migrations)"
podman exec a2u-postgres psql -X -U a2u_db_admin -d a2u -Atqc "$query" > "$work/counts"
echo 'BACKUP_PHASE sandbox_credential'
# Include only the dedicated root-private sandbox token file; never archive live sockets.
if [[ -e "$ROOT/sandbox-runtime/runner.env" ]]; then
  stat -c 'Sandbox backup credential: mode=%a uid=%u type=%F' "$ROOT/sandbox-runtime/runner.env"
  [[ -f "$ROOT/sandbox-runtime/runner.env" && ! -L "$ROOT/sandbox-runtime/runner.env" && "$(stat -c '%a:%u' "$ROOT/sandbox-runtime/runner.env")" == 600:0 ]] || die "Sandbox credential file not private"
  install -m 600 "$ROOT/sandbox-runtime/runner.env" "$work/sandbox.env.backup"
fi
(cd "$work"; sha256sum postgres.dump app-data.tar.gz env.backup db-admin.env.backup counts > SHA256SUMS; if [[ -f sandbox.env.backup ]]; then sha256sum sandbox.env.backup >> SHA256SUMS; fi)
echo 'BACKUP_PHASE encrypted_snapshot'
restic backup --host a2u --tag a2u-offline --json "$work" > "$restore/backup.json"
snapshot="$(python3 - "$restore/backup.json" <<'PY'
import json,sys
ids=[x["snapshot_id"] for line in open(sys.argv[1]) for x in [json.loads(line)] if x.get("message_type")=="summary" and "snapshot_id" in x]
assert len(ids)==1
print(ids[0])
PY
)"
[[ "$snapshot" =~ ^[0-9a-f]{8,64}$ ]] || die "Invalid snapshot ID"
echo 'BACKUP_PHASE encrypted_restore'
restic restore "$snapshot" --target "$restore/files" >/dev/null
mapfile -t dumps < <(find "$restore/files" -type f -name postgres.dump)
[[ "${#dumps[@]}" == 1 ]] || die "Expected one restored dump"
dir="$(dirname "${dumps[0]}")"
(cd "$dir"; sha256sum -c SHA256SUMS >/dev/null; tar -tzf app-data.tar.gz >/dev/null)
testenv="$restore/test.env"
printf 'POSTGRES_PASSWORD=%s\nPOSTGRES_DB=a2u_restore\n' "$(openssl rand -hex 32)" > "$testenv"
echo 'BACKUP_PHASE disposable_database'
podman run -d --pull=never --name "$testname" --network none --env-file "$testenv" docker.io/library/postgres:17-alpine >/dev/null
created=true
wait_for 45 podman exec "$testname" pg_isready -h 127.0.0.1 -U postgres -d a2u_restore || die "Restore test database not ready"
podman exec -i "$testname" pg_restore --exit-on-error --no-owner --no-acl -U postgres -d a2u_restore < "$dir/postgres.dump"
podman exec "$testname" psql -X -U postgres -d a2u_restore -Atqc "$query" > "$restore/counts"
cmp -s "$dir/counts" "$restore/counts" || die "Restored counts differ"
echo 'BACKUP_PHASE repository_integrity'
restic check >/dev/null
echo "Verified encrypted snapshot: $snapshot"
echo "Database restore and application archive checks: PASS (not a complete app recovery drill)"
