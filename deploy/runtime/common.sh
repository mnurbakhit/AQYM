#!/usr/bin/env bash
# Rootful Podman, fixed A2U installation only. Never use compose to switch a live image.
set -euo pipefail
set +x
umask 077
ROOT=/opt/a2u
ENV_FILE="$ROOT/.env"
RUNTIME_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
die(){ echo "ERROR: $*" >&2; exit 1; }
require_root(){ [[ "$(id -u)" == 0 ]] || die "Run as root"; }
# Keep the lifecycle flock in the controlling shell, not Podman/conmon or container children.
podman(){ command podman "$@" 8>&-; }
env_value(){ awk -v key="$1" 'index($0,key "=")==1 {v=substr($0,length(key)+2);n++} END {if(n>1)exit 2;print v}' "$2"; }
is_running(){ [[ "$(podman inspect --format '{{.State.Running}}' "$1" 2>/dev/null)" == true ]]; }
stop_named(){ if podman container exists "$1" && is_running "$1"; then podman stop -t 90 "$1" >/dev/null; fi; }
start_named(){ podman container exists "$1" || die "Missing container $1"; if ! is_running "$1"; then podman start "$1" >/dev/null; fi; }
wait_for(){
  local n="$1"; shift
  for ((i=0;i<n;i++)); do if "$@" >/dev/null 2>&1; then return 0; fi; sleep 2; done
  return 1
}
db_ready(){ podman exec a2u-postgres pg_isready -h 127.0.0.1 -p 5432 -U a2u_db_admin -d a2u; }
api_ready(){ curl -fsS --max-time 4 http://127.0.0.1:3100/api/ready | python3 -c 'import json,sys;r=json.load(sys.stdin);sys.exit(0 if r.get("ready") and r.get("postgresConnected") and r.get("secretsReady") else 1)'; }
runner_ready(){ podman exec a2u-runner node -e 'fetch("http://127.0.0.1:3200/health",{headers:{Authorization:"Bearer "+process.env.A2U_ISOLATED_JS_RUNNER_TOKEN},signal:AbortSignal.timeout(2000)}).then(async r=>{if(!r.ok||!(await r.json()).ok)process.exit(1)}).catch(()=>process.exit(1))'; }
runner_integration(){ podman exec a2u-app node -e 'fetch(process.env.A2U_ISOLATED_JS_RUNNER_URL,{method:"POST",headers:{Authorization:"Bearer "+process.env.A2U_ISOLATED_JS_RUNNER_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({code:"return items;",items:[{json:{ready:true}}]}),signal:AbortSignal.timeout(5000)}).then(async r=>{if(!r.ok||(await r.json()).items?.[0]?.json?.ready!==true)process.exit(1)}).catch(()=>process.exit(1))'; }
runner_enabled(){ [[ "$(env_value A2U_JS_RUNNER_ENABLED "$ENV_FILE")" == true ]]; }
sandbox_enabled(){ [[ "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$ENV_FILE")" == true && "$(env_value A2U_LOCAL_SANDBOX_APPROVED "$ENV_FILE")" == true ]]; }
sandbox_start(){
  [[ "$(podman inspect --format '{{.HostConfig.NetworkMode}}' a2u-local-sandbox)" == none ]] || return 1
  start_named a2u-local-sandbox
  local pid hostns sandboxns
  pid=$(podman inspect --format '{{.State.Pid}}' a2u-local-sandbox) || return 1
  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 1
  hostns=$(readlink /proc/1/ns/net) || return 1
  sandboxns=$(readlink "/proc/$pid/ns/net") || return 1
  [[ "$hostns" != "$sandboxns" ]]
}
validate_public_origins(){
  local file="$1" key value
  for key in A2U_SITE_ORIGIN APP_URL A2U_PERSONAL_AI_ORIGIN; do
    value="$(env_value "$key" "$file")" || die "Duplicate origin setting: $key"
    python3 -c 'import re,sys
from urllib.parse import urlsplit
v=sys.argv[1]
try:
 p=urlsplit(v)
 valid=bool(re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?",v)) and bool(p.hostname) and all(re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?",x) for x in p.hostname.split(".")) and (p.port is None or 1<=p.port<=65535)
except ValueError:
 valid=False
sys.exit(0 if valid else 1)' "$value" || die "Invalid or missing HTTPS origin: $key"
  done
}
# Prepare a private candidate environment only; never edit the live environment.
# Require an explicit operator-selected origin and reject ambiguous duplicate keys.
migrate_candidate_origin(){
  local file="$1" origin="$2"
  [[ "$file" != "$ENV_FILE" && -f "$file" && ! -L "$file" ]] || die "Expected private candidate environment"
  python3 - "$file" "$origin" <<'PY' || die "Candidate origin migration failed"
import os,re,sys,tempfile
from urllib.parse import urlsplit
path,origin=sys.argv[1:]
try:
 p=urlsplit(origin)
 valid=bool(re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?",origin)) and bool(p.hostname) and all(re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?",x) for x in p.hostname.split(".")) and (p.port is None or 1<=p.port<=65535)
except ValueError:
 valid=False
if not valid: sys.exit("Invalid explicit HTTPS origin")
keys=("A2U_SITE_ORIGIN","APP_URL","A2U_PERSONAL_AI_ORIGIN")
with open(path,"rb") as f: lines=f.read().splitlines(keepends=True)
prefixes=tuple(k.encode()+b"=" for k in keys)
if any(sum(line.startswith(prefix) for line in lines)>1 for prefix in prefixes): sys.exit("Duplicate origin setting")
data=b"".join(line for line in lines if not line.startswith(prefixes))
if data and not data.endswith(b"\n"): data+=b"\n"
data+=b"".join(prefix+origin.encode()+b"\n" for prefix in prefixes)
fd,tmp=tempfile.mkstemp(prefix=".origin-",dir=os.path.dirname(path) or ".")
try:
 with os.fdopen(fd,"wb") as f:
  f.write(data)
  f.flush()
  os.fsync(f.fileno())
 os.replace(tmp,path)
finally:
 if os.path.exists(tmp): os.unlink(tmp)
PY
  validate_public_origins "$file"
}
sandbox_candidate_env(){
  local file="$1" tmp
  validate_public_origins "$file"
  tmp=$(mktemp "$ROOT/backups/sandbox-env.XXXXXXXX")
  sed -E '/^(A2U_LOCAL_SANDBOX_ENABLED|A2U_LOCAL_SANDBOX_APPROVED|A2U_LOCAL_SANDBOX_TOKEN)=/d' "$file" > "$tmp"
  printf '\nA2U_LOCAL_SANDBOX_ENABLED=true\nA2U_LOCAL_SANDBOX_APPROVED=true\n' >> "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}
schema_version(){ podman exec a2u-postgres psql -X -U a2u_db_admin -d a2u -Atqc 'SELECT COALESCE(max(version),0) FROM a2u_schema_migrations'; }
require_no_background(){
  for n in a2u-worker a2u-scheduler; do if is_running "$n"; then die "$n must be stopped and drained"; fi; done
  [[ "$(podman exec a2u-postgres psql -X -U a2u_db_admin -d a2u -Atqc "SELECT count(*) FROM a2u_execution_jobs WHERE status='running'")" == 0 ]] || die "Unresolved running execution jobs; review leases before maintenance";
}
require_layout(){
  require_root
  [[ -f "$ENV_FILE" && ! -L "$ENV_FILE" && -f "$ROOT/.a2u-db-admin.env" && ! -L "$ROOT/.a2u-db-admin.env" ]] || die "Expected local environment files missing"
  [[ "$(stat -c '%a:%u' "$ENV_FILE")" == 600:0 && "$(stat -c '%a:%u' "$ROOT/.a2u-db-admin.env")" == 600:0 ]] || die "Environment files must be root-only (600)"
  [[ "$(env_value A2U_DB_USER "$ENV_FILE")" == a2u_app && "$(env_value A2U_DB_NAME "$ENV_FILE")" == a2u ]] || die "Unsupported DB identity"
  podman network exists a2u-net || die "Missing A2U network"
  for n in a2u-postgres-data a2u-app-data a2u-app-logs; do podman volume exists "$n" || die "Missing volume $n"; done
  podman container exists a2u-postgres || die "Missing PostgreSQL container"
}
require_trusted_background(){
  [[ "$(env_value A2U_BACKGROUND_TRUSTED_ONLY "$ENV_FILE")" == true ]] || die "Background runtime requires explicit trusted-only staging approval"
  local result
  result="$(podman exec a2u-postgres psql -X -U a2u_db_admin -d a2u -Atqc "SELECT COALESCE((SELECT data->>'registrationEnabled' FROM a2u_platform_settings WHERE id='default'),'true') || ':' || (SELECT count(*) FROM a2u_users WHERE role<>'super_admin' AND status='active')")"
  [[ "$result" == false:0 ]] || die "Disable public registration and exclude untrusted active users before starting background roles"
}
require_no_manager(){
  for unit in a2u.service podman-compose@a2u.service a2u-autostart.service a2u-runtime.service; do
    if systemctl is-active --quiet "$unit"; then die "Stop conflicting manager $unit in an approved maintenance window first"; fi
  done
}
lock_runtime(){ mkdir -p "$ROOT/backups"; chmod 700 "$ROOT/backups"; exec 8>"$ROOT/backups/.runtime.lock"; flock -n 8 || die "Another runtime operation is active"; }
write_app_env(){
  local original="$1" output="$2" tag="$3" sha="$4" password
  password="$(env_value A2U_DB_PASSWORD "$original")"
  [[ "$password" =~ ^[a-f0-9]{48}$ ]] || die "Unsupported generated DB password format"
  sed -E '/^(A2U_IMAGE_TAG|A2U_SOURCE_COMMIT|DATABASE_URL|A2U_ALLOW_TRUSTED_MEMBER_JS|A2U_TRUSTED_JS_ISOLATION_ATTESTED|A2U_TRUSTED_JS_USER_IDS|A2U_PAID_JS_ENABLED|A2U_PAID_JS_DEDICATED_HOST_APPROVED)=/d' "$original" > "$output"
  printf '\nA2U_IMAGE_TAG=%s\nA2U_SOURCE_COMMIT=%s\nDATABASE_URL=postgresql://a2u_app:%s@a2u-postgres:5432/a2u\nA2U_ALLOW_TRUSTED_MEMBER_JS=false\nA2U_TRUSTED_JS_ISOLATION_ATTESTED=false\nA2U_TRUSTED_JS_USER_IDS=\nA2U_PAID_JS_ENABLED=false\nA2U_PAID_JS_DEDICATED_HOST_APPROVED=false\n' "$tag" "$sha" "$password" >> "$output"
  chmod 600 "$output"
}
activate_env(){ install -m 600 "$1" "$ROOT/.env.runtime-new" && /bin/mv -f "$ROOT/.env.runtime-new" "$ENV_FILE" && cmp -s "$1" "$ENV_FILE"; }
create_app(){
  local image="$1"
  local -a sandbox_args=()
  if [[ "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$ENV_FILE")" == true && "$(env_value A2U_LOCAL_SANDBOX_APPROVED "$ENV_FILE")" == true ]]; then
    local dir="$ROOT/sandbox-runtime"
    [[ -d "$dir/socket" && ! -L "$dir/socket" && -f "$dir/runner.env" && ! -L "$dir/runner.env" ]] || die "Sandbox deployment missing"
    [[ "$(stat -c '%a:%u' "$dir/runner.env")" == 600:0 ]] || die "Sandbox token file not private"
    sandbox_start || die "Local sandbox missing or not isolated"
    sandbox_args=(--env-file "$dir/runner.env" -v "$dir/socket:/run/a2u-sandbox:ro,z")
  fi
  podman run -d --pull=never --name a2u-app --requires=a2u-postgres --network a2u-net --network-alias a2u-app --restart=unless-stopped \
    --env-file "$ENV_FILE" "${sandbox_args[@]}" --env NODE_ENV=production --env PORT=3100 --env NODE_OPTIONS=--max-old-space-size=768 \
    --env A2U_STRICT_SECURITY_HEADERS=true --env A2U_DISABLE_INLINE_SCHEDULER=true --env A2U_DISABLE_INLINE_WORKER=true \
    --env A2U_REQUIRE_POSTGRES=true --env A2U_ENABLE_LIVE_PAYMENT_AUTOMATION=false \
    --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 \
    -v a2u-app-data:/app/.flowcraft-data -v a2u-app-logs:/app/logs -p 127.0.0.1:3100:3100 \
    --health-cmd 'wget -qO- http://127.0.0.1:3100/api/ready >/dev/null 2>&1 || exit 1' \
    --health-interval 20s --health-timeout 5s --health-retries 4 --health-start-period 25s "$image" >/dev/null
}
local_sandbox_ready(){ podman exec a2u-app node --experimental-transform-types --input-type=module -e 'import {localSandboxHealthy} from "./serverLocalSandbox.ts"; if(!await localSandboxHealthy())process.exit(1)'; }
verify_app(){ wait_for 45 api_ready || return 1; if runner_enabled; then wait_for 10 runner_integration || return 1; fi; if [[ "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$ENV_FILE")" == true && "$(env_value A2U_LOCAL_SANDBOX_APPROVED "$ENV_FILE")" == true ]]; then wait_for 10 local_sandbox_ready || return 1; fi; }
