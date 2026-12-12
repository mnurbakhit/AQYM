#!/usr/bin/env bash
set -euo pipefail
source deploy/runtime/common.sh
test_dir=$(mktemp -d)
trap 'rm -rf -- "$test_dir"' EXIT
ROOT="$test_dir";ENV_FILE="$test_dir/.env"
printf 'A2U_DB_PASSWORD=%048d\nA2U_SOURCE_COMMIT=old\nA2U_IMAGE_TAG=old\nA2U_ALLOW_TRUSTED_MEMBER_JS=true\nA2U_TRUSTED_JS_ISOLATION_ATTESTED=true\nA2U_TRUSTED_JS_USER_IDS=test\nSESSION_SECRET=unchanged-test-value\n' 1 > "$test_dir/source"
printf 'A2U_SITE_ORIGIN=https://custom.example.invalid\nAPP_URL=https://custom.example.invalid\nA2U_PERSONAL_AI_ORIGIN=https://custom.example.invalid\n' >> "$test_dir/source"
sha=0123456789abcdef0123456789abcdef01234567
write_app_env "$test_dir/source" "$test_dir/new" git-0123456789ab "$sha"
[[ "$(env_value A2U_SOURCE_COMMIT "$test_dir/new")" == "$sha" ]]
[[ "$(env_value A2U_ALLOW_TRUSTED_MEMBER_JS "$test_dir/new")" == false ]]
[[ "$(env_value A2U_TRUSTED_JS_ISOLATION_ATTESTED "$test_dir/new")" == false ]]
[[ "$(env_value SESSION_SECRET "$test_dir/new")" == unchanged-test-value ]]
mkdir -p "$ROOT/backups"
cp "$test_dir/new" "$test_dir/activation"
sandbox_candidate_env "$test_dir/activation"
[[ "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$test_dir/activation")" == true ]]
[[ "$(env_value A2U_LOCAL_SANDBOX_APPROVED "$test_dir/activation")" == true ]]
[[ "$(env_value SESSION_SECRET "$test_dir/activation")" == unchanged-test-value ]]
[[ -z "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$test_dir/new")" ]]
for key in A2U_SITE_ORIGIN APP_URL A2U_PERSONAL_AI_ORIGIN; do
  [[ "$(env_value "$key" "$test_dir/activation")" == https://custom.example.invalid ]]
done
for invalid in 'http://custom.example.invalid' 'https://custom.example.invalid/path' 'https://user@custom.example.invalid' ''; do
  sed "/^A2U_SITE_ORIGIN=/d" "$test_dir/new" > "$test_dir/invalid"
  printf 'A2U_SITE_ORIGIN=%s\n' "$invalid" >> "$test_dir/invalid"
  cp "$test_dir/invalid" "$test_dir/before"
  if (sandbox_candidate_env "$test_dir/invalid"); then exit 1; fi
  cmp -s "$test_dir/invalid" "$test_dir/before"
done
cp "$test_dir/new" "$test_dir/invalid"
printf 'APP_URL=https://duplicate.example.invalid\n' >> "$test_dir/invalid"
if (sandbox_candidate_env "$test_dir/invalid"); then exit 1; fi
printf 'previous' > "$ENV_FILE"
activate_env "$test_dir/new"
cmp -s "$test_dir/new" "$ENV_FILE"
[[ "$(stat -c %a "$ENV_FILE")" == 600 ]]
printf 'DUP=a\nDUP=b\n' > "$test_dir/duplicate"
if env_value DUP "$test_dir/duplicate"; then exit 1; fi
# Invalid invocation must fail before any Podman call.
if bash deploy/runtime/upgrade.sh --candidate invalid --apply --approve-additive-v7; then exit 1; fi
if bash deploy/runtime/rollback.sh --restore-live; then exit 1; fi
# A Podman invocation must not inherit the lifecycle lock descriptor.
mkdir "$test_dir/bin"
cat > "$test_dir/bin/podman" <<'EOF'
#!/usr/bin/env bash
[[ ! -e /proc/self/fd/8 ]]
EOF
chmod 700 "$test_dir/bin/podman"
export PATH="$test_dir/bin:$PATH"
exec 8>"$test_dir/test.lock"
flock -n 8
podman run
flock -n 8
exec 8>&-
echo 'Runtime shell environment, lock isolation and explicit invocation checks: PASS'


# Exercise the actual refresh script against an isolated legacy manager.
# Stub systemd and layout checks; never access the host's services or /opt/a2u.
for failure in none install health; do
  fixture="$test_dir/manager-$failure"
  mkdir -p "$fixture/candidate" "$fixture/runtime-service" "$fixture/units" "$fixture/bin" "$fixture/backups"
  cp deploy/runtime/refresh-manager.sh "$fixture/candidate/"
  sed -i 's|/etc/systemd/system/|"$ROOT"/units/|g' "$fixture/candidate/refresh-manager.sh"
  cat > "$fixture/candidate/common.sh" <<'MOCK'
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME_DIR="$ROOT/candidate"
die(){ exit 1; }
require_layout(){ :; }
lock_runtime(){ exec 8>"$ROOT/backups/.runtime.lock"; flock -n 8; }
MOCK
  printf '#!/bin/bash\n# new lifecycle\n' > "$fixture/candidate/lifecycle.sh"
  printf '#!/bin/bash\n# new background\n' > "$fixture/candidate/background.sh"
  printf '#!/bin/bash\n# old common\n' > "$fixture/runtime-service/common.sh"
  printf '#!/bin/bash\n# old lifecycle\n' > "$fixture/runtime-service/lifecycle.sh"
  cp "$fixture/runtime-service/common.sh" "$fixture/old-common"
  cp "$fixture/runtime-service/lifecycle.sh" "$fixture/old-lifecycle"
  for unit in a2u-runtime.service a2u-runtime-check.service a2u-runtime-check.timer; do
    touch "$fixture/candidate/$unit" "$fixture/units/$unit"
  done
  cat > "$fixture/bin/systemctl" <<'MOCK'
#!/bin/bash
if [[ "$*" == "start a2u-runtime-check.service" && "$FAILURE" == health ]]; then exit 1; fi
exit 0
MOCK
  cat > "$fixture/bin/install" <<'MOCK'
#!/bin/bash
if [[ "$FAILURE" == install && "${*: -1}" == */background.sh.new ]]; then exit 1; fi
exec /usr/bin/install "$@"
MOCK
  chmod 700 "$fixture/bin/"*
  if FAILURE="$failure" PATH="$fixture/bin:$PATH" bash "$fixture/candidate/refresh-manager.sh" --apply; then
    [[ "$failure" == none ]]
    for f in common.sh lifecycle.sh background.sh; do
      cmp "$fixture/candidate/$f" "$fixture/runtime-service/$f"
    done
  else
    [[ "$failure" != none ]]
    cmp "$fixture/old-common" "$fixture/runtime-service/common.sh"
    cmp "$fixture/old-lifecycle" "$fixture/runtime-service/lifecycle.sh"
    [[ ! -e "$fixture/runtime-service/background.sh" ]]
  fi
  (flock -n 8) 8>"$fixture/backups/.runtime.lock"
done
echo 'Manager refresh success and injected install/health rollback: PASS'

# Domain migration preserves unrelated settings and original source.
cp "$test_dir/new" "$test_dir/domain-candidate"
cp "$test_dir/new" "$test_dir/domain-rollback"
for candidate_file in "$test_dir/domain-candidate" "$test_dir/domain-rollback"; do
  migrate_candidate_origin "$candidate_file" https://a2u-node.cloud
  for key in A2U_SITE_ORIGIN APP_URL A2U_PERSONAL_AI_ORIGIN; do
    [[ "$(env_value "$key" "$candidate_file")" == https://a2u-node.cloud ]]
  done
  [[ "$(env_value SESSION_SECRET "$candidate_file")" == unchanged-test-value ]]
  [[ "$(stat -c %a "$candidate_file")" == 600 ]]
  cp "$candidate_file" "$test_dir/domain-before"
  if (migrate_candidate_origin "$candidate_file" http://bad.invalid); then exit 1; fi
  cmp "$candidate_file" "$test_dir/domain-before"
done
[[ "$(env_value APP_URL "$test_dir/new")" == https://custom.example.invalid ]]
if (migrate_candidate_origin "$ENV_FILE" https://a2u-node.cloud); then exit 1; fi
echo 'Candidate and rollback domain migration: PASS'


# Cleanup runs only against an isolated fixture. Adapt the root UID check for CI.
cleanup_fixture="$test_dir/cleanup"
mkdir -p "$cleanup_fixture/backups"
chmod 700 "$cleanup_fixture/backups"
cp deploy/runtime/cleanup.sh "$cleanup_fixture/"
sed -i "s/== 0:700/== $(id -u):700/;s/s.st_uid!=0/s.st_uid!=os.getuid()/" "$cleanup_fixture/cleanup.sh"
cat > "$cleanup_fixture/common.sh" <<'MOCK'
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
die(){ exit 1; }
require_layout(){ :; }
lock_runtime(){ exec 8>"$ROOT/backups/.runtime.lock"; flock -n 8; }
MOCK
b="$cleanup_fixture/backups"
mkdir "$b/build-v24.abcdefgh" "$b/build-v24.ijklmnop" "$b/build-v24.qrstuvwx" "$b/release-v24.abcdefgh"
touch -d '10 days ago' "$b/build-v24.abcdefgh" "$b/build-v24.qrstuvwx" "$b/release-v24.abcdefgh"
printf '%s\n' "$b/build-v24.qrstuvwx" > "$b/v24-last-release"
ln -s "$b/release-v24.abcdefgh" "$b/build-v24.symlink1"
bash "$cleanup_fixture/cleanup.sh" --dry-run > "$cleanup_fixture/report"
grep -Fx 'WOULD REMOVE build-v24.abcdefgh' "$cleanup_fixture/report"
[[ -d "$b/build-v24.abcdefgh" ]]
(
 flock -n 8
 if bash "$cleanup_fixture/cleanup.sh" --apply 8>&-; then exit 1; fi
) 8>"$b/.runtime.lock"
[[ -d "$b/build-v24.abcdefgh" ]]
bash "$cleanup_fixture/cleanup.sh" --apply
[[ ! -e "$b/build-v24.abcdefgh" && -d "$b/build-v24.ijklmnop" && -d "$b/build-v24.qrstuvwx" && -d "$b/release-v24.abcdefgh" && -L "$b/build-v24.symlink1" ]]
echo 'Safe cleanup retention and lock: PASS'
