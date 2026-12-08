#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
[[ $# == 1 && "$1" == --install ]] || die "Usage: install-service.sh --install"
require_layout
require_no_manager
for unit in a2u.service podman-compose@a2u.service a2u-autostart.service; do
 if systemctl is-enabled --quiet "$unit"; then die "Disable old boot manager $unit first"; fi
done
for n in a2u-app-recovery-old a2u-app-before-runner; do
 if podman container exists "$n"; then die "Review/remove stopped old container $n before installing boot manager";fi
done
[[ ! -e /etc/systemd/system/a2u-runtime.service && ! -e "$ROOT/runtime-service" ]] || die "Existing runtime service; manual update required"
install -d -m 700 "$ROOT/runtime-service"
install -m 700 "$RUNTIME_DIR/common.sh" "$RUNTIME_DIR/lifecycle.sh" "$ROOT/runtime-service/"
install -m 644 "$RUNTIME_DIR/a2u-runtime.service" /etc/systemd/system/a2u-runtime.service
systemd-analyze verify /etc/systemd/system/a2u-runtime.service
systemctl daemon-reload
systemctl enable --now a2u-runtime.service
systemctl is-active --quiet a2u-runtime.service
install -m 644 "$RUNTIME_DIR/a2u-runtime-check.service" "$RUNTIME_DIR/a2u-runtime-check.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now a2u-runtime-check.timer
echo "Boot service active; real reboot test still required."
