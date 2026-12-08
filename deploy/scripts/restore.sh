#!/usr/bin/env bash
set -euo pipefail
umask 077
# Deliberately refuses destructive live restores. Recovery must be validated separately.
echo "Live restore disabled in this staging candidate."
echo "Restore a verified archive into an isolated PostgreSQL database using the recovery guide."
exit 2
