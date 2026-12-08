#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
bash "$APP_DIR/deploy/scripts/preflight.sh" "$MODE"
"${COMPOSE[@]}" up -d --no-build a2u-postgres a2u-app
verify_ready
