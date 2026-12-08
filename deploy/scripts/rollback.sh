#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
source "$APP_DIR/deploy/scripts/release.sh"
[[ "${1:-}" == --last-good && $# == 1 ]] || { echo "Usage: rollback.sh --last-good"; exit 2; }
read -r tag ref < backups/last-good-release.txt
current="${A2U_SOURCE_COMMIT:?Missing source commit}"
currentTag="${A2U_IMAGE_TAG:?Missing image tag}"
[[ "$tag" =~ ^git-[0-9a-f]{12}$ && "$ref" =~ ^[0-9a-f]{40}$ ]]
assert_idle
assert_same_schema "$current" "$ref"
exec 8>backups/.release.lock
flock -n 8 || exit 1
podman image exists "localhost/a2u-platform:$tag"
bash deploy/scripts/backup.sh
if ! switch_image "$tag" "$ref"; then
  switch_image "$currentTag" "$current" || true
  echo "Rollback did not pass readiness."; exit 1
fi
echo "Same-schema image rollback verified."
