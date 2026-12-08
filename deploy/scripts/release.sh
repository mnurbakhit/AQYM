#!/usr/bin/env bash
# Source only after common.sh. Release switching does not alter the Git checkout.
set -euo pipefail
set_release() {
  local tag="$1" ref="$2" tmp
  [[ "$tag" =~ ^git-[0-9a-f]{12}$ && "$ref" =~ ^[0-9a-f]{40}$ ]] || return 2
  tmp="$(mktemp "$APP_DIR/.env.release.XXXXXXXX")"
  sed -e "/^A2U_IMAGE_TAG=/d" -e "/^A2U_SOURCE_COMMIT=/d" "$ENV_FILE" > "$tmp"
  printf '\nA2U_IMAGE_TAG=%s\nA2U_SOURCE_COMMIT=%s\n' "$tag" "$ref" >> "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$ENV_FILE"
  export A2U_IMAGE_TAG="$tag" A2U_SOURCE_COMMIT="$ref"
}
assert_idle() {
  if podman ps --format '{{.Names}}' | grep -Eq '^a2u-(worker|scheduler|runner)$'; then
    echo "Stop and drain A2U worker/scheduler/runner before image switching."; return 1
  fi
}
assert_same_schema() {
  # Conservative: refuse automatic switching across any deployment or persistence change.
  git diff --quiet "$1" "$2" -- src/db serverPostgres.ts serverCrypto.ts serverEnvironment.ts deploy || {
    echo "Schema/persistence/deployment differs. Test an isolated migration and manual release plan."; return 1;
  }
}
switch_image() {
  set_release "$1" "$2" || return 1
  "${COMPOSE[@]}" up -d --no-deps --no-build --force-recreate a2u-app || return 1
  local expected actual
  expected="$(podman image inspect "localhost/a2u-platform:$1" --format '{{.Id}}')" || return 1
  actual="$(podman inspect a2u-app --format '{{.Image}}')" || return 1
  [[ "${expected#sha256:}" == "${actual#sha256:}" ]] || return 1
  verify_ready
}
