#!/usr/bin/env bash
set -euo pipefail
mode="${1:-compatibility}"
[[ "$mode" == compatibility || "$mode" == hardened ]] || { echo "Invalid deployment mode"; exit 2; }
[[ "$(id -u)" == 0 ]] || { echo "Use the same rootful Podman identity for all A2U operations."; exit 1; }
for bin in podman podman-compose curl openssl ss git; do
  command -v "$bin" >/dev/null || { echo "Missing $bin; install separately after approval."; exit 1; }
done
echo "Kernel: $(uname -r)"
podman --version
podman-compose --version
free -h
df -h /opt
echo "Cgroup filesystem: $(stat -fc %T /sys/fs/cgroup)"
cat /proc/cgroups
if [[ "$mode" == hardened ]]; then
  [[ "$(stat -fc %T /sys/fs/cgroup)" == cgroup2fs ]] || { echo "Hardened mode requires cgroup v2. No host modifications made."; exit 1; }
  for c in memory cpu pids; do
    grep -qw "$c" /sys/fs/cgroup/cgroup.controllers || { echo "Missing $c controller"; exit 1; }
  done
  echo "Controller presence is not proof of enforcement; validate actual limits in a disposable test."
else
  echo "Compatibility: no cgroup memory limits; PRIVATE staging only. No kernel/GRUB/cgroup changes."
fi
echo "Existing A2U resources (do not remove automatically):"
podman ps -a --filter name=a2u --format '{{.Names}} {{.Status}}'
podman network ls --format '{{.Name}}' | grep '^a2u-' || true
podman volume ls --format '{{.Name}}' | grep '^a2u-' || true
ss -ltn 'sport = :3100'
echo "Preflight complete (read-only)."
