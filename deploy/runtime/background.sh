#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
[[ $# == 1 && "$1" == --provision-trusted ]] || die "Usage: background.sh --provision-trusted (creates stopped containers only)"
require_layout;require_no_manager;lock_runtime
require_trusted_background
[[ "$(schema_version)" == 7 ]] || die "Schema v7 required"
for n in a2u-worker a2u-scheduler; do
  if podman container exists "$n"; then die "$n already exists; review existing role";fi
done
tag="$(env_value A2U_IMAGE_TAG "$ENV_FILE")"
[[ "$tag" =~ ^git-[a-f0-9]{12}$ ]] || die "Invalid image tag"
image="localhost/a2u-platform:$tag"
podman image exists "$image" || die "Missing app image"
# Track only containers successfully created by this invocation, by immutable ID.
created_ids=()
rollback_provision(){
  local rc=$? id
  trap - EXIT
  if (( rc != 0 )); then
    for id in "${created_ids[@]}"; do
      if ! podman rm "$id" >/dev/null; then
        echo "ERROR: Provisioning rollback failed for container $id; review manually" >&2
      fi
    done
  fi
  exit "$rc"
}
trap rollback_provision EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for role in worker scheduler; do
  sandbox_args=()
  if [[ "$role" == worker ]] && sandbox_enabled; then
    dir="$ROOT/sandbox-runtime"
    [[ -d "$dir/socket" && ! -L "$dir/socket" && -f "$dir/runner.env" && ! -L "$dir/runner.env" ]] || die "Sandbox deployment missing"
    [[ "$(stat -c '%a:%u' "$dir/runner.env")" == 600:0 ]] || die "Sandbox token file not private"
    sandbox_start || die "Local sandbox missing or not isolated"
    sandbox_args=(--env-file "$dir/runner.env" -v "$dir/socket:/run/a2u-sandbox:ro,z")
  fi
  created_id="$(podman create --pull=never --name "a2u-$role" --network a2u-net --restart=no \
    --env-file "$ENV_FILE" "${sandbox_args[@]}" --env NODE_ENV=production --env NODE_OPTIONS=--max-old-space-size=384 \
    --env A2U_REQUIRE_POSTGRES=true --env A2U_DISABLE_INLINE_WORKER=true --env A2U_DISABLE_INLINE_SCHEDULER=true \
    --env A2U_ENABLE_LIVE_PAYMENT_AUTOMATION=false --env A2U_ALLOW_TRUSTED_MEMBER_JS=false --env A2U_BACKGROUND_TRUSTED_ONLY=true \
    --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 \
    -v a2u-app-data:/app/.flowcraft-data -v a2u-app-logs:/app/logs "$image" node --experimental-transform-types "deploy/$role.ts")"
  [[ "$created_id" =~ ^[a-f0-9]{64}$ ]] || die "Unexpected container ID; review $role manually"
  created_ids+=("$created_id")
done
trap - EXIT INT TERM
echo "Stopped background roles provisioned. Only set A2U_BOOT_BACKGROUND=true after trusted staging review."
