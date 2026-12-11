#!/usr/bin/env bash
set -euo pipefail
source deploy/runtime/common.sh
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
ROOT="$tmp";ENV_FILE="$tmp/.env"
printf 'A2U_DB_PASSWORD=%048d\nA2U_SOURCE_COMMIT=old\nA2U_IMAGE_TAG=old\nA2U_ALLOW_TRUSTED_MEMBER_JS=true\nA2U_TRUSTED_JS_ISOLATION_ATTESTED=true\nA2U_TRUSTED_JS_USER_IDS=test\nSESSION_SECRET=unchanged-test-value\n' 1 > "$tmp/source"
sha=0123456789abcdef0123456789abcdef01234567
write_app_env "$tmp/source" "$tmp/new" git-0123456789ab "$sha"
[[ "$(env_value A2U_SOURCE_COMMIT "$tmp/new")" == "$sha" ]]
[[ "$(env_value A2U_ALLOW_TRUSTED_MEMBER_JS "$tmp/new")" == false ]]
[[ "$(env_value A2U_TRUSTED_JS_ISOLATION_ATTESTED "$tmp/new")" == false ]]
[[ "$(env_value SESSION_SECRET "$tmp/new")" == unchanged-test-value ]]
mkdir -p "$ROOT/backups"
cp "$tmp/new" "$tmp/activation"
sandbox_candidate_env "$tmp/activation"
[[ "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$tmp/activation")" == true ]]
[[ "$(env_value A2U_LOCAL_SANDBOX_APPROVED "$tmp/activation")" == true ]]
[[ "$(env_value SESSION_SECRET "$tmp/activation")" == unchanged-test-value ]]
[[ -z "$(env_value A2U_LOCAL_SANDBOX_ENABLED "$tmp/new")" ]]
printf 'previous' > "$ENV_FILE"
activate_env "$tmp/new"
cmp -s "$tmp/new" "$ENV_FILE"
[[ "$(stat -c %a "$ENV_FILE")" == 600 ]]
printf 'DUP=a\nDUP=b\n' > "$tmp/duplicate"
if env_value DUP "$tmp/duplicate"; then exit 1; fi
# Invalid invocation must fail before any Podman call.
if bash deploy/runtime/upgrade.sh --candidate invalid --apply --approve-additive-v7; then exit 1; fi
if bash deploy/runtime/rollback.sh --restore-live; then exit 1; fi
# A Podman invocation must not inherit the lifecycle lock descriptor.
mkdir "$tmp/bin"
cat > "$tmp/bin/podman" <<'EOF'
#!/usr/bin/env bash
[[ ! -e /proc/self/fd/8 ]]
EOF
chmod 700 "$tmp/bin/podman"
export PATH="$tmp/bin:$PATH"
exec 8>"$tmp/test.lock"
flock -n 8
podman run
flock -n 8
exec 8>&-
echo 'Runtime shell environment, lock isolation and explicit invocation checks: PASS'
