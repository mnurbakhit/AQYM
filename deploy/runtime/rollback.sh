#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
[[ $# == 1 && "$1" == --last-image ]] || die "Usage: rollback.sh --last-image (no schema downgrade)"
require_layout;require_no_manager;lock_runtime
backup="$(cat "$ROOT/backups/v24-last-release")"
[[ "$backup" =~ ^/opt/a2u/backups/release-v24\.[a-zA-Z0-9]+$ && -d "$backup" ]] || die "Invalid release record"
[[ -f "$backup/rollback.env" && -f "$backup/candidate.env" ]] || die "Missing release environments"
# Never overwrite configuration changed after the upgrade.
cmp -s "$ENV_FILE" "$backup/candidate.env" || die "Configuration changed since upgrade; manual rollback review required"
start_named a2u-postgres;wait_for 30 db_ready || die "DB unavailable"
require_no_background
oldtag="$(env_value A2U_IMAGE_TAG "$backup/rollback.env")"
newtag="$(env_value A2U_IMAGE_TAG "$backup/candidate.env")"
[[ "$oldtag" =~ ^git-[a-f0-9]{12}$ && "$newtag" =~ ^git-[a-f0-9]{12}$ ]] || die "Invalid image tag"
podman image exists "localhost/a2u-platform:$oldtag" || die "Old image missing"
podman image exists "localhost/a2u-platform:$newtag" || die "Candidate image missing"
if runner_enabled; then start_named a2u-runner; wait_for 20 runner_ready || die "Runner unavailable"; fi
stop_named a2u-app
if ! A2U_PARENT_LOCK=1 bash "$RUNTIME_DIR/backup-verified.sh" --offline; then start_named a2u-app; die "Rollback backup failed"; fi
podman rm a2u-app >/dev/null
activate_env "$backup/rollback.env"
if create_app "localhost/a2u-platform:$oldtag" && verify_app; then
  echo "Previous image ready; schema retained at $(schema_version)."
else
  stop_named a2u-app
  if podman container exists a2u-app; then podman rm a2u-app >/dev/null; fi
  activate_env "$backup/candidate.env"; create_app "localhost/a2u-platform:$newtag"; verify_app || true
  die "Image rollback failed; attempted to recover candidate"
fi
