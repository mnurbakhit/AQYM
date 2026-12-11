#!/usr/bin/env bash
source "$(dirname "$0")/common.sh"
require_layout
echo "Source: $(git -C "$ROOT" rev-parse HEAD)"
echo "Deployed: $(env_value A2U_SOURCE_COMMIT "$ENV_FILE")"
podman ps -a --filter name='^a2u-(app|postgres|runner|local-sandbox|worker|scheduler)$' --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}'
echo "Sandbox flags: $(env_value A2U_LOCAL_SANDBOX_ENABLED "$ENV_FILE") / $(env_value A2U_LOCAL_SANDBOX_APPROVED "$ENV_FILE")"
if is_running a2u-app; then
 podman exec a2u-app node --experimental-transform-types --input-type=module -e 'import fs from "node:fs"; if(!fs.existsSync("./serverLocalSandbox.ts")) {console.log("Sandbox module missing: old application image");process.exit(2)} const m=await import("./serverLocalSandbox.ts");console.log(JSON.stringify({...m.localSandboxStatus?.(),configured:m.localSandboxConfigured(),healthy:await m.localSandboxHealthy()}));'
fi
