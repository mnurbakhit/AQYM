#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
[[ $# == 1 && "$1" == --apply ]] || die "Usage: refresh-manager.sh --apply"
require_layout
systemctl is-active --quiet a2u-runtime.service || die "Existing runtime service must be active"
[[ -d "$ROOT/runtime-service" && ! -L "$ROOT/runtime-service" && -f "$ROOT/runtime-service/common.sh" && -f "$ROOT/runtime-service/lifecycle.sh" ]] || die "Existing installed manager required"
# Unit definitions are unchanged. Refresh all mutually dependent runtime scripts.
files=(common.sh lifecycle.sh background.sh)
for f in "${files[@]}"; do
  [[ -f "$RUNTIME_DIR/$f" && ! -L "$RUNTIME_DIR/$f" ]] || die "Missing candidate script: $f"
  [[ ! -L "$ROOT/runtime-service/$f" && ! -L "$ROOT/runtime-service/$f.new" && ! -e "$ROOT/runtime-service/$f.new" ]] || die "Unsafe installed script path: $f"
  if [[ -e "$ROOT/runtime-service/$f" ]]; then [[ -f "$ROOT/runtime-service/$f" ]] || die "Invalid installed script: $f"; fi
  bash -n "$RUNTIME_DIR/$f"
done
for u in a2u-runtime.service a2u-runtime-check.service a2u-runtime-check.timer; do
  cmp -s "$RUNTIME_DIR/$u" "/etc/systemd/system/$u" || die "Installed unit differs: $u"
done
changed=false
lock_held=false
backup=
timer_active=false
if systemctl is-active --quiet a2u-runtime-check.timer; then timer_active=true; fi
finish(){
  rc=$?
  trap - EXIT
  if [[ "$rc" != 0 && "$changed" == true ]]; then
    # Restore exactly the previous script set, including absent legacy background.sh.
    if [[ "$lock_held" != true ]]; then lock_runtime; fi
    for f in "${files[@]}"; do
      rm -f -- "$ROOT/runtime-service/$f.new"
      if [[ -f "$backup/$f" ]]; then
        install -m 700 "$backup/$f" "$ROOT/runtime-service/$f.new"
        mv -f "$ROOT/runtime-service/$f.new" "$ROOT/runtime-service/$f"
      else
        rm -f -- "$ROOT/runtime-service/$f"
      fi
    done
  fi
  exec 8>&-
  if [[ "$timer_active" == true ]]; then systemctl start a2u-runtime-check.timer || exit 1; fi
  exit "$rc"
}
trap finish EXIT
systemctl stop a2u-runtime-check.timer
systemctl stop a2u-runtime-check.service
lock_runtime
lock_held=true
backup=$(mktemp -d "$ROOT/backups/manager-v245.XXXXXXXX")
for f in "${files[@]}"; do
  if [[ -f "$ROOT/runtime-service/$f" ]]; then
    install -m 700 "$ROOT/runtime-service/$f" "$backup/$f"
  fi
done
changed=true
for f in "${files[@]}"; do
  install -m 700 "$RUNTIME_DIR/$f" "$ROOT/runtime-service/$f.new"
  mv -f "$ROOT/runtime-service/$f.new" "$ROOT/runtime-service/$f"
done
# Release lock before invoking the installed service, which uses its own lock.
exec 8>&-
lock_held=false
systemctl start a2u-runtime-check.service
echo "Installed manager refreshed; previous scripts: $backup"
