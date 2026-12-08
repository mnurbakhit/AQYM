#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"
"${COMPOSE[@]}" stop a2u-scheduler a2u-worker a2u-app a2u-postgres
