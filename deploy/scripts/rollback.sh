#!/usr/bin/env bash
set -euo pipefail
echo "Automatic rollback disabled until schema-compatible recovery and rollback are verified."
echo "Use a separate staging checkout and an isolated database for release validation."
exit 2
