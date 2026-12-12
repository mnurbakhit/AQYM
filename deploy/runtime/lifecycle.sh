#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
require_layout
lock_runtime
stop_background(){
  local failed=0
  stop_named a2u-scheduler || failed=1
  stop_named a2u-worker || failed=1
  return "$failed"
}
background_failure(){
  stop_background || die "Background stop failed; operator intervention required"
  die "$*"
}
# Validate both roles before starting either. Keep trusted-only policy intact.
reconcile_background(){
  if [[ "$(env_value A2U_BOOT_BACKGROUND "$ENV_FILE")" != true ]]; then
    stop_background || die "Background stop failed; operator intervention required"
    return 0
  fi
  local n app_image role_image
  # Run the policy in a subshell so a denial can stop existing roles too.
  if ! (require_trusted_background); then
    stop_background || die "Background stop failed; operator intervention required"
    die "Background policy denied"
  fi
  app_image=$(podman inspect a2u-app --format '{{.Image}}') || background_failure "Cannot inspect app image"
  for n in a2u-worker a2u-scheduler; do
    if ! role_image=$(podman inspect "$n" --format '{{.Image}}') || [[ "$role_image" != "$app_image" ]]; then
      stop_background || die "Background stop failed; operator intervention required"
      die "Background image missing or differs; reprovision $n"
    fi
  done
  if ! (start_named a2u-worker && start_named a2u-scheduler && is_running a2u-worker && is_running a2u-scheduler); then
    stop_background || die "Background stop failed; operator intervention required"
    die "Background start failed"
  fi
}
case "${1:-}" in
 start)
  (start_named a2u-postgres) || background_failure "PostgreSQL start failed";wait_for 45 db_ready || background_failure "PostgreSQL not ready"
  if runner_enabled; then (start_named a2u-runner) || background_failure "Runner start failed";wait_for 30 runner_ready || background_failure "Runner not ready";fi
  if sandbox_enabled; then (sandbox_start) || background_failure "Local sandbox startup/isolation failed"; fi
  (start_named a2u-app) || background_failure "Application start failed";verify_app || background_failure "A2U API or Runner not ready"
  reconcile_background
  echo "A2U runtime ready";;
 stop)
  for n in a2u-scheduler a2u-worker a2u-app a2u-local-sandbox a2u-runner a2u-postgres; do stop_named "$n";done
  echo "A2U runtime stopped";;
 check)
  systemctl is-active --quiet a2u-runtime.service || exit 0
  is_running a2u-postgres && db_ready || background_failure "PostgreSQL requires operator review"
  if runner_enabled; then (start_named a2u-runner) || background_failure "Runner start failed"; wait_for 10 runner_ready || background_failure "Runner unhealthy"; fi
  if sandbox_enabled; then (sandbox_start) || background_failure "Local sandbox requires operator review"; fi
  (start_named a2u-app) || background_failure "Application start failed"; verify_app || background_failure "Application or sandbox unhealthy; review logs"
  reconcile_background
  ;;
 status)
  podman ps -a --filter name='^a2u-(postgres|app|runner|local-sandbox|worker|scheduler)$' --format 'table {{.Names}}\t{{.Status}}'
  verify_app;;
 *)die "Usage: lifecycle.sh start|stop|check|status";;
esac
