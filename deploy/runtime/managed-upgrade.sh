#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
require_layout
[[ $# == 4 && "$1" == --candidate && "$2" =~ ^[0-9a-f]{40}$ && "$3" == --apply && ( "$4" == --approve-additive-v7 || "$4" == --approve-schema-v7-image-only ) ]] || die "Usage: managed-upgrade.sh --candidate FULL_SHA --apply {--approve-additive-v7|--approve-schema-v7-image-only}"
[[ "$(git -C "$RUNTIME_DIR" rev-parse HEAD)" == "$2" ]] || die "Check out reviewed candidate first"
command -v restic >/dev/null || die "Restic required"
systemctl is-active --quiet a2u-runtime.service || die "Expected existing v2.3 boot manager"
systemctl is-enabled --quiet a2u-runtime.service || die "Expected enabled runtime service"
for n in a2u-worker a2u-scheduler;do if is_running "$n";then die "Drain background roles first";fi;done
[[ "$(env_value A2U_BOOT_BACKGROUND "$ENV_FILE")" != true ]] || die "Disable background boot before migration"
# Preserve existing installed v2.3 lifecycle scripts: compatible with the local trusted runner.
# Do not reinstall or overwrite systemd configuration during an application upgrade.
finish(){
  rc=$?
  trap - EXIT
  if systemctl start a2u-runtime.service && systemctl start a2u-runtime-check.timer; then
    echo "Existing boot manager and health timer restored."
  else
    echo "Runtime recovery requires operator review." >&2
    exit 1
  fi
  exit "$rc"
}
trap finish EXIT
systemctl stop a2u-runtime-check.timer
systemctl stop a2u-runtime-check.service
systemctl stop a2u-runtime.service
bash "$RUNTIME_DIR/upgrade.sh" "$@"
