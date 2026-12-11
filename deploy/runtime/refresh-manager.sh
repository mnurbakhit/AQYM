#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
[[ $# == 1 && "$1" == --apply ]] || die "Usage: refresh-manager.sh --apply"
require_layout
systemctl is-active --quiet a2u-runtime.service || die "Existing runtime service must be active"
[[ -d "$ROOT/runtime-service" && ! -L "$ROOT/runtime-service" && -f "$ROOT/runtime-service/common.sh" && -f "$ROOT/runtime-service/lifecycle.sh" ]] || die "Existing installed manager required"
# Unit definitions are unchanged. Only update the two existing reviewed scripts.
for u in a2u-runtime.service a2u-runtime-check.service a2u-runtime-check.timer; do
  cmp -s "$RUNTIME_DIR/$u" "/etc/systemd/system/$u" || die "Installed unit differs: $u"
done
bash -n "$RUNTIME_DIR/common.sh"; bash -n "$RUNTIME_DIR/lifecycle.sh"
changed=false
backup=
timer_active=false
if systemctl is-active --quiet a2u-runtime-check.timer; then timer_active=true; fi
finish(){
  rc=$?
  trap - EXIT
  if [[ "$rc" != 0 && "$changed" == true ]]; then
    install -m 700 "$backup/common.sh" "$backup/lifecycle.sh" "$ROOT/runtime-service/"
  fi
  exec 8>&-
  if [[ "$timer_active" == true ]]; then systemctl start a2u-runtime-check.timer || exit 1; fi
  exit "$rc"
}
trap finish EXIT
systemctl stop a2u-runtime-check.timer
systemctl stop a2u-runtime-check.service
lock_runtime
backup=$(mktemp -d "$ROOT/backups/manager-v245.XXXXXXXX")
install -m 700 "$ROOT/runtime-service/common.sh" "$ROOT/runtime-service/lifecycle.sh" "$backup/"
changed=true
for f in common.sh lifecycle.sh; do
  install -m 700 "$RUNTIME_DIR/$f" "$ROOT/runtime-service/$f.new"
  mv -f "$ROOT/runtime-service/$f.new" "$ROOT/runtime-service/$f"
done
# Release lock before invoking the installed service, which uses its own lock.
exec 8>&-
systemctl start a2u-runtime-check.service
echo "Installed manager refreshed; previous scripts: $backup"
