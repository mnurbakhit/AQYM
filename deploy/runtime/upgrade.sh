#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
[[ $# == 4 && "$1" == --candidate && "$2" =~ ^[0-9a-f]{40}$ && "$3" == --apply && ( "$4" == --approve-additive-v7 || "$4" == --approve-schema-v7-image-only ) ]] || die "Usage: upgrade.sh --candidate FULL_SHA --apply {--approve-additive-v7|--approve-schema-v7-image-only}"
mode="$4"
candidate="$2"
require_layout
require_no_manager
lock_runtime
repo="$(git -C "$RUNTIME_DIR" rev-parse --show-toplevel)"
[[ "$(git -C "$repo" rev-parse HEAD)" == "$candidate" ]] || die "Run from reviewed candidate checkout"
git -C "$repo" diff --quiet && git -C "$repo" diff --cached --quiet || die "Candidate tracked files modified"
oldsha="$(env_value A2U_SOURCE_COMMIT "$ENV_FILE")"
oldtag="$(env_value A2U_IMAGE_TAG "$ENV_FILE")"
[[ "$oldsha" =~ ^[0-9a-f]{40}$ && "$oldtag" == "git-${oldsha:0:12}" ]] || die "Missing valid old release metadata"
git -C "$repo" merge-base --is-ancestor "$oldsha" "$candidate" || die "Candidate must descend from deployed revision"
[[ "$oldsha" != "$candidate" ]] || die "Already on candidate"
oldimage="localhost/a2u-platform:$oldtag"
newtag="git-${candidate:0:12}"
newimage="localhost/a2u-platform:$newtag"
podman image exists "$oldimage" || die "Old image missing"
podman container exists a2u-app || die "Existing app missing"
[[ "$(podman inspect a2u-app --format '{{.Image}}' | sed 's/^sha256://')" == "$(podman image inspect "$oldimage" --format '{{.Id}}' | sed 's/^sha256://')" ]] || die "Existing app image does not match release metadata"
# This script deliberately supports only the known rootful compatibility layout.
[[ "$(env_value A2U_ALLOW_TRUSTED_MEMBER_JS "$ENV_FILE")" != true ]] || die "Disable legacy member execution before upgrade"
command -v restic >/dev/null || die "Restic required"
adminpass="$(env_value POSTGRES_PASSWORD "$ROOT/.a2u-db-admin.env")"
[[ "$adminpass" =~ ^[a-f0-9]{48}$ ]] || die "Unsupported DB admin password format"
start_named a2u-postgres
wait_for 30 db_ready || die "Database unavailable"
expected_source=6
if [[ "$mode" == --approve-schema-v7-image-only ]]; then
  expected_source=7
  # This compatibility installer intentionally does not recreate a remote paid runner setup.
  [[ "$(env_value A2U_PAID_JS_ENABLED "$ENV_FILE")" != true && "$(env_value A2U_PAID_JS_DEDICATED_HOST_APPROVED "$ENV_FILE")" != true ]] || die "Remote paid runner already configured; use reviewed deployment preserving its mounts and credentials"
fi
[[ "$(schema_version)" == "$expected_source" ]] || die "Unexpected source schema for requested upgrade mode"
require_no_background
if runner_enabled; then start_named a2u-runner; wait_for 20 runner_ready || die "Runner not ready"; fi
backup="$(mktemp -d "$ROOT/backups/release-v24.XXXXXXXX")"
install -m 600 "$ENV_FILE" "$backup/previous.env"
podman inspect a2u-app > "$backup/previous-container.json"
build="$(mktemp -d "$ROOT/backups/build-v24.XXXXXXXX")"
trap 'rm -rf -- "$build"' EXIT
git -C "$repo" archive "$candidate" | tar -xf - -C "$build"
echo "Building reviewed candidate (private log: $backup/build.log)"
podman build -f "$build/deploy/Containerfile" -t "$newimage" "$build" > "$backup/build.log" 2>&1
write_app_env "$backup/previous.env" "$backup/candidate.env" "$newtag" "$candidate"
# Explicit operator activation is applied to candidate only, never to the running old app.
if [[ "${A2U_ACTIVATE_LOCAL_SANDBOX:-}" == 1 ]]; then
  [[ "$mode" == --approve-schema-v7-image-only ]] || die "Sandbox activation requires schema 7"
  sandbox_start || die "Sandbox preflight required"
  sandbox_candidate_env "$backup/candidate.env"
fi
write_app_env "$backup/previous.env" "$backup/rollback.env" "$oldtag" "$oldsha"
# Prior images may not support the local sandbox. Fail closed on rollback.
sed -i -E '/^A2U_LOCAL_SANDBOX_(ENABLED|APPROVED)=/d' "$backup/rollback.env"
printf '\nA2U_LOCAL_SANDBOX_ENABLED=false\nA2U_LOCAL_SANDBOX_APPROVED=false\n' >> "$backup/rollback.env"
# EXIT handles explicit validation failures as well as command errors.
changed=false
success=false
finish(){
  trap - EXIT
  rm -rf -- "$build"
  rm -f "$backup/migration.env"
  if [[ "$success" == true ]]; then return 0; fi
  echo "Upgrade failed; attempting old image recovery. Schema is never downgraded." >&2
  if [[ "$changed" == false ]] && podman container exists a2u-app; then
    start_named a2u-app
    verify_app || echo "Previous app readiness failed; inspect private logs."
  else
    stop_named a2u-app || true
    if podman container exists a2u-app; then podman rm a2u-app >/dev/null || { echo "Cannot remove failed app; manual review required"; exit 1; }; fi
    if activate_env "$backup/rollback.env" && create_app "$oldimage" && verify_app; then
      echo "Previous image API recovered."
    else
      stop_named a2u-app || true
      echo "Rollback failed; keep A2U offline and inspect private logs." >&2
    fi
  fi
  echo "Protected release directory: $backup"
  exit 1
}
trap finish EXIT
stop_named a2u-app
if ! A2U_PARENT_LOCK=1 bash "$RUNTIME_DIR/backup-verified.sh" --offline > "$backup/backup.log" 2>&1; then
  echo "Backup verification failed; protected log: $backup/backup.log" >&2
  grep -E '^BACKUP_PHASE [a-z_]+
grep -E "^Verified encrypted snapshot:|^Database restore" "$backup/backup.log"
if [[ "$mode" == --approve-additive-v7 ]]; then
{
  # Admin migration runs only in the existing database container's network namespace.
  # Use literal loopback: CNI DNS must never send privileged migration traffic to a public/host address.
  printf 'DATABASE_URL=postgresql://a2u_db_admin:%s@127.0.0.1:5432/a2u\nA2U_DB_USER=a2u_app\nNODE_ENV=production\n' "$adminpass"
  grep -E '^(A2U_ENCRYPTION_KEY|A2U_ENCRYPTION_KEY_VERSION|A2U_ENCRYPTION_PREVIOUS_KEYS|SESSION_SECRET)=' "$backup/candidate.env"
} > "$backup/migration.env"
unset adminpass
dbid="$(podman inspect a2u-postgres --format '{{.Id}}')"
[[ "$dbid" =~ ^[a-f0-9]{64}$ ]] || die "Cannot identify existing A2U PostgreSQL container"
is_running a2u-postgres && db_ready || die "A2U PostgreSQL unavailable before migration"
echo "Migrating via A2U PostgreSQL network namespace (no external DNS)."
podman run --rm --pull=never --network "container:$dbid" --cap-drop ALL --security-opt no-new-privileges --env-file "$backup/migration.env" "$newimage" node --experimental-transform-types serverMigrate.ts > "$backup/migration.log" 2>&1
rm -f "$backup/migration.env"
else
  unset adminpass
  echo "Schema v7 image-only upgrade: no administrator migration or DDL."
fi
[[ "$(schema_version)" == 7 ]]
changed=true
activate_env "$backup/candidate.env"
podman rm a2u-app >/dev/null
create_app "$newimage"
verify_app
printf '%s\n' "$backup" > "$ROOT/backups/.v24-last-release.new"
chmod 600 "$ROOT/backups/.v24-last-release.new"
/bin/mv -f "$ROOT/backups/.v24-last-release.new" "$ROOT/backups/v24-last-release"
success=true
echo "Candidate API ready. Verify browser login and workflows before enabling boot service."
echo "Release directory: $backup"
echo "Worker/scheduler remain stopped. No other service, database container, or volume was replaced."
 "$backup/backup.log" | tail -1 >&2 || true
  exit 1
fi
grep -E "^Verified encrypted snapshot:|^Database restore" "$backup/backup.log"
if [[ "$mode" == --approve-additive-v7 ]]; then
{
  # Admin migration runs only in the existing database container's network namespace.
  # Use literal loopback: CNI DNS must never send privileged migration traffic to a public/host address.
  printf 'DATABASE_URL=postgresql://a2u_db_admin:%s@127.0.0.1:5432/a2u\nA2U_DB_USER=a2u_app\nNODE_ENV=production\n' "$adminpass"
  grep -E '^(A2U_ENCRYPTION_KEY|A2U_ENCRYPTION_KEY_VERSION|A2U_ENCRYPTION_PREVIOUS_KEYS|SESSION_SECRET)=' "$backup/candidate.env"
} > "$backup/migration.env"
unset adminpass
dbid="$(podman inspect a2u-postgres --format '{{.Id}}')"
[[ "$dbid" =~ ^[a-f0-9]{64}$ ]] || die "Cannot identify existing A2U PostgreSQL container"
is_running a2u-postgres && db_ready || die "A2U PostgreSQL unavailable before migration"
echo "Migrating via A2U PostgreSQL network namespace (no external DNS)."
podman run --rm --pull=never --network "container:$dbid" --cap-drop ALL --security-opt no-new-privileges --env-file "$backup/migration.env" "$newimage" node --experimental-transform-types serverMigrate.ts > "$backup/migration.log" 2>&1
rm -f "$backup/migration.env"
else
  unset adminpass
  echo "Schema v7 image-only upgrade: no administrator migration or DDL."
fi
[[ "$(schema_version)" == 7 ]]
changed=true
activate_env "$backup/candidate.env"
podman rm a2u-app >/dev/null
create_app "$newimage"
verify_app
printf '%s\n' "$backup" > "$ROOT/backups/.v24-last-release.new"
chmod 600 "$ROOT/backups/.v24-last-release.new"
/bin/mv -f "$ROOT/backups/.v24-last-release.new" "$ROOT/backups/v24-last-release"
success=true
echo "Candidate API ready. Verify browser login and workflows before enabling boot service."
echo "Release directory: $backup"
echo "Worker/scheduler remain stopped. No other service, database container, or volume was replaced."
