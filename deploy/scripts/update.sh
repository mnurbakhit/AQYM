#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
source "$APP_DIR/deploy/scripts/release.sh"
[[ "${1:-}" == --candidate && "${2:-}" =~ ^[0-9a-f]{40}$ && $# == 2 ]] || {
  echo "Usage: update.sh --candidate <reviewed full commit SHA>"; exit 2;
}
current="${A2U_SOURCE_COMMIT:?Missing source commit; manual recovery required}"
oldtag="${A2U_IMAGE_TAG:?Missing image tag}"
candidate="$2"
git cat-file -e "$candidate^{commit}"
git merge-base --is-ancestor "$current" "$candidate" || { echo "Candidate is not a fast-forward."; exit 1; }
assert_idle
assert_same_schema "$current" "$candidate"
exec 8>backups/.release.lock
flock -n 8 || exit 1
podman image exists "localhost/a2u-platform:$oldtag"
bash deploy/scripts/backup.sh
dir="$(mktemp -d "$APP_DIR/backups/build.XXXXXXXX")"
cleanup(){ git worktree remove --force "$dir" >/dev/null 2>&1 || true; rmdir "$dir" 2>/dev/null || true; }
trap cleanup EXIT
git worktree add --detach "$dir" "$candidate"
newtag="git-${candidate:0:12}"
podman build -t "localhost/a2u-platform:$newtag" -f "$dir/deploy/Containerfile" "$dir"
printf '%s %s\n' "$oldtag" "$current" > backups/last-good-release.txt
if switch_image "$newtag" "$candidate"; then
  echo "Same-schema image update verified. Workers remain stopped."
else
  echo "Update failed, attempting image rollback."
  switch_image "$oldtag" "$current" || { echo "Rollback failed; keep service private and investigate."; exit 1; }
  exit 1
fi
