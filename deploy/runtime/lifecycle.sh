#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
require_layout
lock_runtime
case "${1:-}" in
 start)
  start_named a2u-postgres;wait_for 45 db_ready || die "PostgreSQL not ready"
  if runner_enabled; then start_named a2u-runner;wait_for 30 runner_ready || die "Runner not ready";fi
  if sandbox_enabled; then sandbox_start || die "Local sandbox startup/isolation failed"; fi
  start_named a2u-app;verify_app || die "A2U API or Runner not ready"
  # Background roles are not automatically provisioned or enabled on existing shared VPS.
  if [[ "$(env_value A2U_BOOT_BACKGROUND "$ENV_FILE")" == true ]]; then
    require_trusted_background
    for n in a2u-worker a2u-scheduler; do
      [[ "$(podman inspect "$n" --format '{{.Image}}')" == "$(podman inspect a2u-app --format '{{.Image}}')" ]] || die "Background image differs; reprovision $n"
    done
    start_named a2u-worker;start_named a2u-scheduler
    is_running a2u-worker && is_running a2u-scheduler || die "Background start failed"
  fi
  echo "A2U runtime ready";;
 stop)
  for n in a2u-scheduler a2u-worker a2u-app a2u-local-sandbox a2u-runner a2u-postgres; do stop_named "$n";done
  echo "A2U runtime stopped";;
 check)
  systemctl is-active --quiet a2u-runtime.service || exit 0
  is_running a2u-postgres && db_ready || die "PostgreSQL requires operator review"
  if runner_enabled; then start_named a2u-runner; wait_for 10 runner_ready || die "Runner unhealthy"; fi
  if sandbox_enabled; then sandbox_start || die "Local sandbox requires operator review"; fi
  start_named a2u-app; verify_app || die "Application or sandbox unhealthy; review logs"
  ;;
 status)
  podman ps -a --filter name='^a2u-(postgres|app|runner|local-sandbox|worker|scheduler)$' --format 'table {{.Names}}\t{{.Status}}'
  verify_app;;
 *)die "Usage: lifecycle.sh start|stop|check|status";;
esac
