#!/usr/bin/env bash
# ==============================================================================
# A2U VPS Phase 01 — Read-Only Server Security & Environment Audit
# Strictly READ-ONLY: Makes zero changes to existing services, DBs, or configs.
# Usage: sudo bash deploy/scripts/01-audit.sh
# ==============================================================================
set -euo pipefail

REPORT_DIR="${A2U_AUDIT_DIR:-/tmp/a2u-audit-$(date +%Y%m%d-%H%M%S)}"
mkdir -p "${REPORT_DIR}"
REPORT_FILE="${REPORT_DIR}/audit-report.txt"

section() {
  echo "" | tee -a "${REPORT_FILE}"
  echo "======================================================================" | tee -a "${REPORT_FILE}"
  echo "  $1" | tee -a "${REPORT_FILE}"
  echo "======================================================================" | tee -a "${REPORT_FILE}"
}

run_ro() {
  local label="$1"
  shift
  echo "--- ${label} ---" | tee -a "${REPORT_FILE}"
  if "$@" >>"${REPORT_FILE}" 2>&1; then
    true
  else
    echo "(command returned non-zero or binary not installed)" >>"${REPORT_FILE}"
  fi
}

echo "A2U VPS Phase 01 Read-Only Audit started at $(date -u +%Y-%m-%dT%H:%M:%SZ)" | tee "${REPORT_FILE}"

section "1. OS, Kernel, CPU, Memory, Swap & Disk"
run_ro "OS Release" cat /etc/os-release
run_ro "Kernel" uname -a
run_ro "CPU Info" lscpu
run_ro "Memory & Swap" free -h
run_ro "Swap Devices" swapon --show
run_ro "Disk Usage" df -hT
run_ro "Top Memory Processes" ps aux --sort=-%mem

section "2. Listening Ports & Active Services"
run_ro "Listening TCP/UDP Sockets" ss -tulpn
run_ro "Port 3100 Availability Check" bash -c 'ss -tln | grep -E ":3100\b" || echo "OK: Port 3100 is free for A2U"'
run_ro "Failed Systemd Units" systemctl --failed --no-pager

section "3. Security Posture (SSH, Firewalld, Fail2ban, Auditd, SELinux)"
run_ro "Firewalld Active Zones & Rules" firewall-cmd --list-all
run_ro "Fail2ban Status" fail2ban-client status
run_ro "Auditd Status" systemctl status auditd --no-pager
run_ro "SELinux Status" sestatus
run_ro "SSH Effective Config (Sanitized)" bash -c 'sshd -T 2>/dev/null | grep -E "^(port|permitrootlogin|passwordauthentication|pubkeyauthentication|maxauthtries|allowusers)" || true'

section "4. Container Runtime (Podman / Buildah)"
run_ro "Podman Version" podman --version
run_ro "Podman Containers" podman ps -a
run_ro "Podman Networks" podman network ls
run_ro "Podman Volumes" podman volume ls

section "5. Apache HTTP Server & SSL Certificates (Read-Only)"
run_ro "Apache Config Test" apachectl configtest
run_ro "Apache VirtualHosts" apachectl -S
run_ro "Let's Encrypt Certificates" certbot certificates

section "6. Existing Databases & Mail/Backup Health (Read-Only)"
run_ro "PostgreSQL Service" systemctl status postgresql --no-pager
run_ro "MariaDB Service" systemctl status mariadb --no-pager
run_ro "Postfix / Dovecot / Bacula Status" systemctl status postfix dovecot bacula-dir --no-pager

echo ""
echo "Phase 01 Read-Only Audit complete."
echo "Saved report to: ${REPORT_FILE}"
echo "No host files, services, or databases were modified."
