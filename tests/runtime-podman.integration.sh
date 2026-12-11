#!/usr/bin/env bash
# Disposable CI runner only. Never run this fixture on a real deployment.
set -euo pipefail
set +x
umask 077
[[ "${GITHUB_ACTIONS:-}" == true && "${A2U_PODMAN_TEST:-}" == disposable && "$(id -u)" == 0 ]] || { echo "Disposable rootful CI required"; exit 2; }
repo="$(git rev-parse --show-toplevel)"
candidate="$(git rev-parse HEAD)"
source_schema="${A2U_TEST_SOURCE_SCHEMA:-6}"
case "$source_schema" in
  6) base=e49fe5bf3ef09b23233c6d41381bea1ea18f08ea; mode=--approve-additive-v7;;
  7) base=36f57949811121ec92ddf613455eb260496fffc8; mode=--approve-schema-v7-image-only;;
  *) exit 2;;
esac
[[ ! -e /opt/a2u ]] || { echo "Refusing existing /opt/a2u"; exit 1; }
for n in a2u-postgres a2u-app a2u-runner a2u-local-sandbox a2u-worker a2u-scheduler ci-unrelated-sentinel; do
  if podman container exists "$n"; then echo "Refusing existing container";exit 1;fi
done
for v in a2u-postgres-data a2u-app-data a2u-app-logs; do
  if podman volume exists "$v"; then echo "Refusing existing volume";exit 1;fi
done
if podman network exists a2u-net; then echo "Refusing existing network";exit 1;fi
work="$(mktemp -d)"
mkdir -m 700 /opt/a2u
cleanup(){
  local rc=$?
  if [[ "$rc" != 0 ]]; then
    echo "Disposable lifecycle rehearsal failed (exit $rc)."
    # Only readiness, container status and safe phase labels; no inspect/env/compose logs.
    podman ps -a --format '{{.Names}} {{.Status}}' || true
    curl -sS --max-time 3 http://127.0.0.1:3100/api/ready || true
    for log in /opt/a2u/backups/release-v24.*/backup.log; do
      [[ -f "$log" ]] || continue
      grep -E '^BACKUP_PHASE [a-z_]+$|^ERROR: (Sandbox credential file not private|Environment files must be root-only \(600\)|Missing backup password|Restored counts differ|Restore test database not ready|Expected one restored dump)
  fi
  for n in a2u-app a2u-runner a2u-local-sandbox a2u-worker a2u-scheduler a2u-postgres ci-unrelated-sentinel; do podman rm -f "$n" >/dev/null 2>&1 || true;done
  for v in a2u-postgres-data a2u-app-data a2u-app-logs; do podman volume rm "$v" >/dev/null 2>&1 || true;done
  podman network rm a2u-net >/dev/null 2>&1 || true
  rm -rf -- "$work" /opt/a2u
}
trap cleanup EXIT
source deploy/runtime/common.sh
mkdir "$work/old"
git archive "$base" | tar -xf - -C "$work/old"
oldtag="git-${base:0:12}"
oldimage="localhost/a2u-platform:$oldtag"
podman pull docker.io/library/postgres:17-alpine >/dev/null
podman build -f "$work/old/deploy/Containerfile" -t "$oldimage" "$work/old" > "$work/old-build.log" 2>&1
podman build -f execution-runner/Containerfile -t localhost/a2u-wasm-runner:staging execution-runner > "$work/runner-build.log" 2>&1
podman network create a2u-net >/dev/null
for v in a2u-postgres-data a2u-app-data a2u-app-logs; do podman volume create "$v" >/dev/null;done
app_password="$(openssl rand -hex 24)"
admin_password="$(openssl rand -hex 24)"
runner_token="$(openssl rand -hex 32)"
printf 'POSTGRES_PASSWORD=%s\n' "$admin_password" > /opt/a2u/.a2u-db-admin.env
{
  printf 'A2U_DB_USER=a2u_app\nA2U_DB_NAME=a2u\nA2U_DB_PASSWORD=%s\n' "$app_password"
  printf 'DATABASE_URL=postgresql://a2u_app:%s@a2u-postgres:5432/a2u\n' "$app_password"
  printf 'SESSION_SECRET=%s\nA2U_ENCRYPTION_KEY=%s\nA2U_ENCRYPTION_KEY_VERSION=2\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)"
  printf 'A2U_BACKUP_PASSPHRASE=%s\n' "$(openssl rand -hex 32)"
  printf 'A2U_IMAGE_TAG=%s\nA2U_SOURCE_COMMIT=%s\n' "$oldtag" "$base"
  printf 'A2U_JS_RUNNER_ENABLED=true\nA2U_RUNNER_MODE=trusted-staging\nA2U_ISOLATED_JS_RUNNER_URL=http://a2u-runner:3200/execute\nA2U_ISOLATED_JS_RUNNER_TOKEN=%s\n' "$runner_token"
  printf 'A2U_ALLOW_TRUSTED_MEMBER_JS=false\nA2U_BOOT_BACKGROUND=false\n'
} > "$ENV_FILE"
printf 'A2U_DB_USER=a2u_app\nA2U_DB_PASSWORD=%s\nPOSTGRES_USER=a2u_db_admin\nPOSTGRES_DB=a2u\nPGDATA=/var/lib/postgresql/data/pgdata\nPOSTGRES_PASSWORD=%s\n' "$app_password" "$admin_password" > "$work/pg.env"
printf 'DATABASE_URL=postgresql://a2u_db_admin:%s@a2u-postgres:5432/a2u\nA2U_DB_USER=a2u_app\nNODE_ENV=production\n' "$admin_password" > "$work/migrate.env"
grep -E '^(SESSION_SECRET|A2U_ENCRYPTION_KEY|A2U_ENCRYPTION_KEY_VERSION)=' "$ENV_FILE" >> "$work/migrate.env"
printf 'A2U_RUNNER_MODE=trusted-staging\nA2U_ISOLATED_JS_RUNNER_TOKEN=%s\nRUNNER_HOST=0.0.0.0\nPORT=3200\n' "$runner_token" > "$work/runner.env"
unset app_password admin_password runner_token
podman run -d --name a2u-postgres --network a2u-net --network-alias a2u-postgres --env-file "$work/pg.env" -v a2u-postgres-data:/var/lib/postgresql/data -v "$repo/deploy/postgres/10-init.sh:/docker-entrypoint-initdb.d/10-init.sh:ro" docker.io/library/postgres:17-alpine >/dev/null
wait_for 45 db_ready
podman run --rm --network a2u-net --env-file "$work/migrate.env" "$oldimage" node --experimental-transform-types serverMigrate.ts >/dev/null
[[ "$(schema_version)" == "$source_schema" ]]
podman run -d --name a2u-runner --network a2u-net --network-alias a2u-runner --read-only --tmpfs /tmp:rw,noexec,nosuid,size=16m --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --env-file "$work/runner.env" localhost/a2u-wasm-runner:staging >/dev/null
wait_for 30 runner_ready
podman run -d --name ci-unrelated-sentinel --network none --entrypoint /bin/sleep docker.io/library/postgres:17-alpine 3600 >/dev/null
pgid="$(podman inspect a2u-postgres --format '{{.Id}}')"
sentinel="$(podman inspect ci-unrelated-sentinel --format '{{.Id}}')"
create_app "$oldimage";verify_app
# Seed real account + owned workflow via old application HTTP API. Keep cookie/token in private file.
python3 - "$work/account" <<'PY'
import json,urllib.request,sys
base="http://127.0.0.1:3100"
def call(path,data,token=None,method="POST"):
 h={"Content-Type":"application/json","X-Requested-With":"A2U"}
 if token:h["Authorization"]="Bearer "+token
 with urllib.request.urlopen(urllib.request.Request(base+path,data=json.dumps(data).encode(),headers=h,method=method),timeout=15) as r:return json.load(r)
a=call("/api/auth/register",{"name":"Podman Fixture","email":"podman-fixture@example.invalid","password":"TestPassword-1234!","preferredLocale":"en"})
wf={"id":"wf_user_enrichment","name":"Preserved production fixture","description":"ci","active":False,"flowType":"standard","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","nodes":[],"edges":[]}
call("/api/workspace/workflows/"+wf["id"],{"workflow":wf},a["token"],"PUT")
with open(sys.argv[1],"w") as f:json.dump({"token":a["token"],"id":a["user"]["id"]},f)
PY
mkdir -m 700 /opt/a2u/backups
export RESTIC_REPOSITORY=/opt/a2u/backups/restic
export RESTIC_PASSWORD="$(env_value A2U_BACKUP_PASSPHRASE "$ENV_FILE")"
restic init >/dev/null
# Set explicit fixture ownership/modes without relaxing the release guard.
chown 0:0 "$ENV_FILE" /opt/a2u/.a2u-db-admin.env
chmod 600 "$ENV_FILE" /opt/a2u/.a2u-db-admin.env
stat -c 'fixture: %n mode=%a owner=%u' "$ENV_FILE" /opt/a2u/.a2u-db-admin.env
echo "Old schema $source_schema ready; starting reviewed upgrade rehearsal."
# Require the migration to use the intended DB namespace, not CNI DNS.
# The actual v6-to-v7 migration must still succeed and retain the old account.
if [[ "$source_schema" == 7 ]]; then
  # Real app container must reach the approved networkless sandbox after image switch.
  podman build -f local-sandbox/Containerfile -t localhost/a2u-local-sandbox:ci local-sandbox > "$work/local-build.log" 2>&1
  install -d -m 700 "$ROOT/sandbox-runtime"
  install -d -m 700 -o 1001 -g 1001 "$ROOT/sandbox-runtime/socket"
  printf 'A2U_LOCAL_SANDBOX_TOKEN=%s\n' "$(openssl rand -hex 32)" > "$ROOT/sandbox-runtime/runner.env"
  podman run -d --name a2u-local-sandbox --network none --pid private --ipc private --user 1001:1001 --read-only --read-only-tmpfs=false --cap-drop ALL --security-opt no-new-privileges --pids-limit 16 --cpus 1 --ulimit core=0:0 --tmpfs /tmp:rw,noexec,nosuid,nodev,size=8m --env-file "$ROOT/sandbox-runtime/runner.env" -v "$ROOT/sandbox-runtime/socket:/socket:rw,z" localhost/a2u-local-sandbox:ci >/dev/null
  python3 - "$ROOT/sandbox-runtime/socket/runner.sock" "$ROOT/sandbox-runtime/runner.env" <<'PY'
import sys,runpy
sys.argv[2]=open(sys.argv[2]).read().strip().split("=",1)[1]
runpy.run_path("tests/local-sandbox-smoke.py",run_name="__main__")
PY
  A2U_ACTIVATE_LOCAL_SANDBOX=1 bash deploy/runtime/upgrade.sh --candidate "$candidate" --apply "$mode"
  [[ "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$ENV_FILE")" == true ]]
  local_sandbox_ready
else
  bash deploy/runtime/upgrade.sh --candidate "$candidate" --apply "$mode"
fi
release_dir="$(cat /opt/a2u/backups/v24-last-release)"
if [[ "$source_schema" == 6 ]]; then
  grep -q 'Dedicated A2U schema ready' "$release_dir/migration.log"
else
  [[ ! -e "$release_dir/migration.log" ]]
fi
[[ "$(schema_version)" == 7 ]]
verify_app
verify_fixture(){
  python3 - "$work/account" <<'PY'
import json,urllib.request,sys
a=json.load(open(sys.argv[1]))
req=urllib.request.Request("http://127.0.0.1:3100/api/workspace/state",headers={"Authorization":"Bearer "+a["token"]})
with urllib.request.urlopen(req,timeout=10) as r:d=json.load(r)
assert any(w["id"]=="wf_user_enrichment" and w["name"]=="Preserved production fixture" for w in d["workflows"])
PY
  [[ "$(podman inspect a2u-postgres --format '{{.Id}}')" == "$pgid" ]]
  [[ "$(podman inspect ci-unrelated-sentinel --format '{{.Id}}')" == "$sentinel" ]]
  is_running ci-unrelated-sentinel
}
verify_fixture
echo "Schema $source_schema upgrade and old account/workflow retention: PASS"
if [[ "$source_schema" == 7 ]]; then
  # Real HTTP on a paid-disabled compatibility deployment. Synthetic settled receipt only.
  podman exec a2u-app node --experimental-transform-types --input-type=module -e "import {getPool,closePool} from './src/db/index.ts'; import {persistBillingOrder,settleBillingOrder,updatePlatformSettings} from './serverStore.ts'; import {USAGE_PLAN_CATALOG} from './src/data/usagePlans.ts'; const u=(await getPool().query(\"SELECT id FROM a2u_users WHERE email='podman-fixture@example.invalid'\")).rows[0]; await persistBillingOrder({id:'ci-invoice-receipt',userId:u.id,gateway:'stripe',mode:'live',plan:USAGE_PLAN_CATALOG[1],period:'monthly',amountCents:1900,currency:'USD',createdAt:new Date().toISOString(),origin:'https://example.invalid'}); await settleBillingOrder('ci-invoice-receipt','pi_ci_invoice'); await updatePlatformSettings('ci@example.invalid',{codeNodeEnabled:true,manualRunsEnabled:true}); await closePool();"
  python3 - "$work/account" <<'PY'
import json,sys,urllib.request,urllib.error
base="http://127.0.0.1:3100"
token=json.load(open(sys.argv[1]))["token"]
def call(path,data=None,token=None):
    h={"Content-Type":"application/json","X-Requested-With":"A2U"}
    if token:h["Authorization"]="Bearer "+token
    req=urllib.request.Request(base+path,data=None if data is None else json.dumps(data).encode(),headers=h)
    try:
        with urllib.request.urlopen(req,timeout=15) as r:return r.status,json.load(r)
    except urllib.error.HTTPError as e:return e.code,json.load(e)
code="return items.map(({ json }) => ({ json: { invoice: json.invoice, daysOverdue: json.daysOverdue, balance: Number(json.total) - Number(json.paid) } }));"
payload={"code":code,"items":[{"json":{"invoice":"INV-20","daysOverdue":18,"total":300,"paid":100}}]}
status,p=call("/api/code/permission",token=token)
assert status==200 and p["allowed"]
status,p=call("/api/code/execute",payload,token)
assert status==200 and p["items"]==[{"json":{"invoice":"INV-20","daysOverdue":18,"balance":200}}]
assert call("/api/code/execute",{**payload,"code":code+" "},token)[0]==200
assert call("/api/code/execute",payload)[0]==401
status,free=call("/api/auth/register",{"name":"Free Fixture","email":"ci-free@example.invalid","password":"TestPassword-1234!","preferredLocale":"en"})
assert status==201
status,p=call("/api/code/execute",payload,free["token"])
assert status==200 and p["items"]==[{"json":{"invoice":"INV-20","daysOverdue":18,"balance":200}}]
status,p=call("/api/code/permission",token=free["token"])
assert status==200 and p["allowed"] is True and p["planId"]=="free" and p["dailyLimit"]==100 and p["usedToday"]==1
status,p=call("/api/code/execute",{"code":"return items.map(i=>({json:{heartbeat:'ok',value:i.json.total*2}}));","items":[{"json":{"total":7}}],"role":"super_admin","userId":"forged"},free["token"])
assert status==200 and p["items"]==[{"json":{"heartbeat":"ok","value":14}}]
assert call("/api/code/permission",token=free["token"])[1]["usedToday"]==2
assert call("/api/code/permission",token=token)[1]["usedToday"]==2
assert call("/api/code/execute",{"code":"while(true){}","items":[]},free["token"])[0]==422
assert call("/api/code/permission",token=free["token"])[1]["usedToday"]==3
print("Real container HTTP: Free custom heartbeat, isolated attempt count, timeout, invoice and anonymous denial: PASS")
PY
fi
bash deploy/runtime/lifecycle.sh stop
if [[ "$source_schema" == 7 ]]; then ! is_running a2u-local-sandbox; fi
bash deploy/runtime/lifecycle.sh start
if [[ "$source_schema" == 7 ]]; then is_running a2u-local-sandbox; local_sandbox_ready; fi
verify_fixture
echo "Named Podman stop/start and runner readiness: PASS"
bash deploy/runtime/rollback.sh --last-image
[[ "$(schema_version)" == 7 ]]
verify_fixture
verify_app
[[ "$(env_value A2U_SOURCE_COMMIT "$ENV_FILE")" == "$base" ]]
[[ "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$ENV_FILE")" == false ]]
[[ "$(env_value A2U_LOCAL_SANDBOX_APPROVED "$ENV_FILE")" == false ]]
echo "Old image rollback on retained schema 7: PASS"
restic snapshots --json | python3 -c 'import json,sys;assert len(json.load(sys.stdin))>=2'
echo "Verified encrypted backup, disposable restore, upgrade and image rollback: PASS"
 "$log" || true
      # The CI fixture owns all data. Print only classified failure signals, never raw log lines.
      for signal in 'permission denied' 'no space left' 'connection refused' 'invalid snapshot' 'wrong password' 'Fatal:' 'ERROR:'; do
        if grep -qiF "$signal" "$log"; then printf 'Backup log signal: %s\n' "$signal"; fi
      done
    done
  fi
  for n in a2u-app a2u-runner a2u-local-sandbox a2u-worker a2u-scheduler a2u-postgres ci-unrelated-sentinel; do podman rm -f "$n" >/dev/null 2>&1 || true;done
  for v in a2u-postgres-data a2u-app-data a2u-app-logs; do podman volume rm "$v" >/dev/null 2>&1 || true;done
  podman network rm a2u-net >/dev/null 2>&1 || true
  rm -rf -- "$work" /opt/a2u
}
trap cleanup EXIT
source deploy/runtime/common.sh
mkdir "$work/old"
git archive "$base" | tar -xf - -C "$work/old"
oldtag="git-${base:0:12}"
oldimage="localhost/a2u-platform:$oldtag"
podman pull docker.io/library/postgres:17-alpine >/dev/null
podman build -f "$work/old/deploy/Containerfile" -t "$oldimage" "$work/old" > "$work/old-build.log" 2>&1
podman build -f execution-runner/Containerfile -t localhost/a2u-wasm-runner:staging execution-runner > "$work/runner-build.log" 2>&1
podman network create a2u-net >/dev/null
for v in a2u-postgres-data a2u-app-data a2u-app-logs; do podman volume create "$v" >/dev/null;done
app_password="$(openssl rand -hex 24)"
admin_password="$(openssl rand -hex 24)"
runner_token="$(openssl rand -hex 32)"
printf 'POSTGRES_PASSWORD=%s\n' "$admin_password" > /opt/a2u/.a2u-db-admin.env
{
  printf 'A2U_DB_USER=a2u_app\nA2U_DB_NAME=a2u\nA2U_DB_PASSWORD=%s\n' "$app_password"
  printf 'DATABASE_URL=postgresql://a2u_app:%s@a2u-postgres:5432/a2u\n' "$app_password"
  printf 'SESSION_SECRET=%s\nA2U_ENCRYPTION_KEY=%s\nA2U_ENCRYPTION_KEY_VERSION=2\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)"
  printf 'A2U_BACKUP_PASSPHRASE=%s\n' "$(openssl rand -hex 32)"
  printf 'A2U_IMAGE_TAG=%s\nA2U_SOURCE_COMMIT=%s\n' "$oldtag" "$base"
  printf 'A2U_JS_RUNNER_ENABLED=true\nA2U_RUNNER_MODE=trusted-staging\nA2U_ISOLATED_JS_RUNNER_URL=http://a2u-runner:3200/execute\nA2U_ISOLATED_JS_RUNNER_TOKEN=%s\n' "$runner_token"
  printf 'A2U_ALLOW_TRUSTED_MEMBER_JS=false\nA2U_BOOT_BACKGROUND=false\n'
} > "$ENV_FILE"
printf 'A2U_DB_USER=a2u_app\nA2U_DB_PASSWORD=%s\nPOSTGRES_USER=a2u_db_admin\nPOSTGRES_DB=a2u\nPGDATA=/var/lib/postgresql/data/pgdata\nPOSTGRES_PASSWORD=%s\n' "$app_password" "$admin_password" > "$work/pg.env"
printf 'DATABASE_URL=postgresql://a2u_db_admin:%s@a2u-postgres:5432/a2u\nA2U_DB_USER=a2u_app\nNODE_ENV=production\n' "$admin_password" > "$work/migrate.env"
grep -E '^(SESSION_SECRET|A2U_ENCRYPTION_KEY|A2U_ENCRYPTION_KEY_VERSION)=' "$ENV_FILE" >> "$work/migrate.env"
printf 'A2U_RUNNER_MODE=trusted-staging\nA2U_ISOLATED_JS_RUNNER_TOKEN=%s\nRUNNER_HOST=0.0.0.0\nPORT=3200\n' "$runner_token" > "$work/runner.env"
unset app_password admin_password runner_token
podman run -d --name a2u-postgres --network a2u-net --network-alias a2u-postgres --env-file "$work/pg.env" -v a2u-postgres-data:/var/lib/postgresql/data -v "$repo/deploy/postgres/10-init.sh:/docker-entrypoint-initdb.d/10-init.sh:ro" docker.io/library/postgres:17-alpine >/dev/null
wait_for 45 db_ready
podman run --rm --network a2u-net --env-file "$work/migrate.env" "$oldimage" node --experimental-transform-types serverMigrate.ts >/dev/null
[[ "$(schema_version)" == "$source_schema" ]]
podman run -d --name a2u-runner --network a2u-net --network-alias a2u-runner --read-only --tmpfs /tmp:rw,noexec,nosuid,size=16m --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --env-file "$work/runner.env" localhost/a2u-wasm-runner:staging >/dev/null
wait_for 30 runner_ready
podman run -d --name ci-unrelated-sentinel --network none --entrypoint /bin/sleep docker.io/library/postgres:17-alpine 3600 >/dev/null
pgid="$(podman inspect a2u-postgres --format '{{.Id}}')"
sentinel="$(podman inspect ci-unrelated-sentinel --format '{{.Id}}')"
create_app "$oldimage";verify_app
# Seed real account + owned workflow via old application HTTP API. Keep cookie/token in private file.
python3 - "$work/account" <<'PY'
import json,urllib.request,sys
base="http://127.0.0.1:3100"
def call(path,data,token=None,method="POST"):
 h={"Content-Type":"application/json","X-Requested-With":"A2U"}
 if token:h["Authorization"]="Bearer "+token
 with urllib.request.urlopen(urllib.request.Request(base+path,data=json.dumps(data).encode(),headers=h,method=method),timeout=15) as r:return json.load(r)
a=call("/api/auth/register",{"name":"Podman Fixture","email":"podman-fixture@example.invalid","password":"TestPassword-1234!","preferredLocale":"en"})
wf={"id":"wf_user_enrichment","name":"Preserved production fixture","description":"ci","active":False,"flowType":"standard","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z","nodes":[],"edges":[]}
call("/api/workspace/workflows/"+wf["id"],{"workflow":wf},a["token"],"PUT")
with open(sys.argv[1],"w") as f:json.dump({"token":a["token"],"id":a["user"]["id"]},f)
PY
mkdir -m 700 /opt/a2u/backups
export RESTIC_REPOSITORY=/opt/a2u/backups/restic
export RESTIC_PASSWORD="$(env_value A2U_BACKUP_PASSPHRASE "$ENV_FILE")"
restic init >/dev/null
# Set explicit fixture ownership/modes without relaxing the release guard.
chown 0:0 "$ENV_FILE" /opt/a2u/.a2u-db-admin.env
chmod 600 "$ENV_FILE" /opt/a2u/.a2u-db-admin.env
stat -c 'fixture: %n mode=%a owner=%u' "$ENV_FILE" /opt/a2u/.a2u-db-admin.env
echo "Old schema $source_schema ready; starting reviewed upgrade rehearsal."
# Require the migration to use the intended DB namespace, not CNI DNS.
# The actual v6-to-v7 migration must still succeed and retain the old account.
if [[ "$source_schema" == 7 ]]; then
  # Real app container must reach the approved networkless sandbox after image switch.
  podman build -f local-sandbox/Containerfile -t localhost/a2u-local-sandbox:ci local-sandbox > "$work/local-build.log" 2>&1
  install -d -m 700 "$ROOT/sandbox-runtime"
  install -d -m 700 -o 1001 -g 1001 "$ROOT/sandbox-runtime/socket"
  printf 'A2U_LOCAL_SANDBOX_TOKEN=%s\n' "$(openssl rand -hex 32)" > "$ROOT/sandbox-runtime/runner.env"
  podman run -d --name a2u-local-sandbox --network none --pid private --ipc private --user 1001:1001 --read-only --read-only-tmpfs=false --cap-drop ALL --security-opt no-new-privileges --pids-limit 16 --cpus 1 --ulimit core=0:0 --tmpfs /tmp:rw,noexec,nosuid,nodev,size=8m --env-file "$ROOT/sandbox-runtime/runner.env" -v "$ROOT/sandbox-runtime/socket:/socket:rw,z" localhost/a2u-local-sandbox:ci >/dev/null
  python3 - "$ROOT/sandbox-runtime/socket/runner.sock" "$ROOT/sandbox-runtime/runner.env" <<'PY'
import sys,runpy
sys.argv[2]=open(sys.argv[2]).read().strip().split("=",1)[1]
runpy.run_path("tests/local-sandbox-smoke.py",run_name="__main__")
PY
  A2U_ACTIVATE_LOCAL_SANDBOX=1 bash deploy/runtime/upgrade.sh --candidate "$candidate" --apply "$mode"
  [[ "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$ENV_FILE")" == true ]]
  local_sandbox_ready
else
  bash deploy/runtime/upgrade.sh --candidate "$candidate" --apply "$mode"
fi
release_dir="$(cat /opt/a2u/backups/v24-last-release)"
if [[ "$source_schema" == 6 ]]; then
  grep -q 'Dedicated A2U schema ready' "$release_dir/migration.log"
else
  [[ ! -e "$release_dir/migration.log" ]]
fi
[[ "$(schema_version)" == 7 ]]
verify_app
verify_fixture(){
  python3 - "$work/account" <<'PY'
import json,urllib.request,sys
a=json.load(open(sys.argv[1]))
req=urllib.request.Request("http://127.0.0.1:3100/api/workspace/state",headers={"Authorization":"Bearer "+a["token"]})
with urllib.request.urlopen(req,timeout=10) as r:d=json.load(r)
assert any(w["id"]=="wf_user_enrichment" and w["name"]=="Preserved production fixture" for w in d["workflows"])
PY
  [[ "$(podman inspect a2u-postgres --format '{{.Id}}')" == "$pgid" ]]
  [[ "$(podman inspect ci-unrelated-sentinel --format '{{.Id}}')" == "$sentinel" ]]
  is_running ci-unrelated-sentinel
}
verify_fixture
echo "Schema $source_schema upgrade and old account/workflow retention: PASS"
if [[ "$source_schema" == 7 ]]; then
  # Real HTTP on a paid-disabled compatibility deployment. Synthetic settled receipt only.
  podman exec a2u-app node --experimental-transform-types --input-type=module -e "import {getPool,closePool} from './src/db/index.ts'; import {persistBillingOrder,settleBillingOrder,updatePlatformSettings} from './serverStore.ts'; import {USAGE_PLAN_CATALOG} from './src/data/usagePlans.ts'; const u=(await getPool().query(\"SELECT id FROM a2u_users WHERE email='podman-fixture@example.invalid'\")).rows[0]; await persistBillingOrder({id:'ci-invoice-receipt',userId:u.id,gateway:'stripe',mode:'live',plan:USAGE_PLAN_CATALOG[1],period:'monthly',amountCents:1900,currency:'USD',createdAt:new Date().toISOString(),origin:'https://example.invalid'}); await settleBillingOrder('ci-invoice-receipt','pi_ci_invoice'); await updatePlatformSettings('ci@example.invalid',{codeNodeEnabled:true,manualRunsEnabled:true}); await closePool();"
  python3 - "$work/account" <<'PY'
import json,sys,urllib.request,urllib.error
base="http://127.0.0.1:3100"
token=json.load(open(sys.argv[1]))["token"]
def call(path,data=None,token=None):
    h={"Content-Type":"application/json","X-Requested-With":"A2U"}
    if token:h["Authorization"]="Bearer "+token
    req=urllib.request.Request(base+path,data=None if data is None else json.dumps(data).encode(),headers=h)
    try:
        with urllib.request.urlopen(req,timeout=15) as r:return r.status,json.load(r)
    except urllib.error.HTTPError as e:return e.code,json.load(e)
code="return items.map(({ json }) => ({ json: { invoice: json.invoice, daysOverdue: json.daysOverdue, balance: Number(json.total) - Number(json.paid) } }));"
payload={"code":code,"items":[{"json":{"invoice":"INV-20","daysOverdue":18,"total":300,"paid":100}}]}
status,p=call("/api/code/permission",token=token)
assert status==200 and p["allowed"]
status,p=call("/api/code/execute",payload,token)
assert status==200 and p["items"]==[{"json":{"invoice":"INV-20","daysOverdue":18,"balance":200}}]
assert call("/api/code/execute",{**payload,"code":code+" "},token)[0]==200
assert call("/api/code/execute",payload)[0]==401
status,free=call("/api/auth/register",{"name":"Free Fixture","email":"ci-free@example.invalid","password":"TestPassword-1234!","preferredLocale":"en"})
assert status==201
status,p=call("/api/code/execute",payload,free["token"])
assert status==200 and p["items"]==[{"json":{"invoice":"INV-20","daysOverdue":18,"balance":200}}]
status,p=call("/api/code/permission",token=free["token"])
assert status==200 and p["allowed"] is True and p["planId"]=="free" and p["dailyLimit"]==100 and p["usedToday"]==1
status,p=call("/api/code/execute",{"code":"return items.map(i=>({json:{heartbeat:'ok',value:i.json.total*2}}));","items":[{"json":{"total":7}}],"role":"super_admin","userId":"forged"},free["token"])
assert status==200 and p["items"]==[{"json":{"heartbeat":"ok","value":14}}]
assert call("/api/code/permission",token=free["token"])[1]["usedToday"]==2
assert call("/api/code/permission",token=token)[1]["usedToday"]==2
assert call("/api/code/execute",{"code":"while(true){}","items":[]},free["token"])[0]==422
assert call("/api/code/permission",token=free["token"])[1]["usedToday"]==3
print("Real container HTTP: Free custom heartbeat, isolated attempt count, timeout, invoice and anonymous denial: PASS")
PY
fi
bash deploy/runtime/lifecycle.sh stop
if [[ "$source_schema" == 7 ]]; then ! is_running a2u-local-sandbox; fi
bash deploy/runtime/lifecycle.sh start
if [[ "$source_schema" == 7 ]]; then is_running a2u-local-sandbox; local_sandbox_ready; fi
verify_fixture
echo "Named Podman stop/start and runner readiness: PASS"
bash deploy/runtime/rollback.sh --last-image
[[ "$(schema_version)" == 7 ]]
verify_fixture
verify_app
[[ "$(env_value A2U_SOURCE_COMMIT "$ENV_FILE")" == "$base" ]]
[[ "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$ENV_FILE")" == false ]]
[[ "$(env_value A2U_LOCAL_SANDBOX_APPROVED "$ENV_FILE")" == false ]]
echo "Old image rollback on retained schema 7: PASS"
restic snapshots --json | python3 -c 'import json,sys;assert len(json.load(sys.stdin))>=2'
echo "Verified encrypted backup, disposable restore, upgrade and image rollback: PASS"
