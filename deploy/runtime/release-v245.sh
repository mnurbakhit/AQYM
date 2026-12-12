#!/usr/bin/env bash
# Explicit one-shot operator release; no kernel, firewall, unrelated service or DB schema changes.
source "$(dirname "$0")/common.sh"
[[ $# == 3 && "$1" == --candidate && "$2" =~ ^[a-f0-9]{40}$ && "$3" == --approve-local-sandbox ]] || die "Usage: release-v245.sh --candidate FULL_SHA --approve-local-sandbox"
require_layout
candidate="$2"
cd "$ROOT"
[[ "$(git rev-parse HEAD)" == "$candidate" ]] || die "Checkout exact CI-reviewed candidate"
git diff --quiet && git diff --cached --quiet || die "Tracked files changed"
[[ "$(env_value A2U_SOURCE_COMMIT "$ENV_FILE")" != "$candidate" ]] || die "Already deployed candidate; use diagnostic and manager refresh"
systemctl is-active --quiet a2u-runtime.service || die "Existing runtime manager required"
for n in a2u-worker a2u-scheduler; do if is_running "$n"; then die "Drain background roles first"; fi; done
[[ "$(env_value A2U_BOOT_BACKGROUND "$ENV_FILE")" != true ]] || die "Disable background boot first"
if ! podman container exists a2u-local-sandbox; then
  bash deploy/local-sandbox/setup.sh --install
else
  # Reuse only the existing known, root-owned network-none sandbox; no destructive replacement.
  [[ -d "$ROOT/sandbox-runtime/socket" && ! -L "$ROOT/sandbox-runtime/socket" && -f "$ROOT/sandbox-runtime/runner.env" && ! -L "$ROOT/sandbox-runtime/runner.env" && "$(stat -c '%a:%u' "$ROOT/sandbox-runtime/runner.env")" == 600:0 ]] || die "Existing sandbox layout needs review"
  existing_image=$(podman inspect --format '{{.Image}}' a2u-local-sandbox | sed 's/^sha256://')
  reviewed=false
  for tag in git-100676daa487 git-7df7f99e417c git-c998a68ae2d0 "git-$(printf %.12s "$candidate")"; do
    if podman image exists "localhost/a2u-local-sandbox:$tag"; then
      if [[ "$existing_image" == "$(podman image inspect --format '{{.Id}}' "localhost/a2u-local-sandbox:$tag" | sed 's/^sha256://')" ]]; then reviewed=true; fi
    fi
  done
  [[ "$reviewed" == true ]] || die "Existing sandbox image not recognized; review before reuse"
  sandbox_start || die "Existing sandbox not isolated"
  python3 - "$ROOT/sandbox-runtime/socket/runner.sock" "$ROOT/sandbox-runtime/runner.env" <<'PY'
import sys,runpy
sys.argv[2]=open(sys.argv[2]).read().strip().split("=",1)[1]
runpy.run_path("tests/local-sandbox-smoke.py",run_name="__main__")
PY
fi
A2U_ACTIVATE_LOCAL_SANDBOX=1 bash deploy/runtime/managed-upgrade.sh --candidate "$candidate" --apply --approve-schema-v7-image-only
bash deploy/runtime/refresh-manager.sh --apply
echo "Release and runtime manager ready; verify real member workflow and personal AI."
