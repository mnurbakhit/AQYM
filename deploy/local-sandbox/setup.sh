#!/usr/bin/env bash
set -euo pipefail
set +x
umask 077
[[ $# == 1 && ( "$1" == --probe || "$1" == --install ) ]] || { echo "Usage: $0 --probe|--install";exit 2; }
[[ $(id -u) == 0 ]] || { echo "Root required";exit 2; }
cd /opt/a2u
git diff --quiet && git diff --cached --quiet
sha=$(git rev-parse HEAD)
[[ "$sha" =~ ^[0-9a-f]{40}$ ]]
image="localhost/a2u-local-sandbox:git-$(printf %.12s "$sha")"
podman build -f local-sandbox/Containerfile -t "$image" local-sandbox
work=$(mktemp -d /opt/a2u/backups/local-sandbox-probe.XXXXXX)
name="a2u-local-probe-$(basename "$work" | cut -d. -f2)"
cleanup(){ podman rm -f "$name" >/dev/null 2>&1 || true; rm -rf -- "$work"; }
trap cleanup EXIT
install -d -m 700 -o 1001 -g 1001 "$work/socket"
install -m 600 -o 0 -g 0 /dev/null "$work/runner.env"
printf 'A2U_LOCAL_SANDBOX_TOKEN=%s\n' "$(openssl rand -hex 32)" > "$work/runner.env"
[[ "$(stat -c '%a:%u' "$work/runner.env")" == 600:0 ]]
run_sandbox(){
 local n="$1" d="$2";shift 2
 podman run -d --pull=never --name "$n" --network none --pid private --ipc private --user 1001:1001 \
   --read-only --read-only-tmpfs=false --cap-drop ALL --security-opt no-new-privileges \
   --pids-limit 16 --cpus 1 --ulimit core=0:0 \
   --tmpfs /tmp:rw,noexec,nosuid,nodev,size=8m --env-file "$d/runner.env" \
   -v "$d/socket:/socket:rw,z" "$@" "$image" >/dev/null
}
run_sandbox "$name" "$work"
verify_namespace(){
 local n="$1" pid hostns sandboxns mode
 pid=$(podman inspect --format '{{.State.Pid}}' "$n") || return 1
 mode=$(podman inspect --format '{{.HostConfig.NetworkMode}}' "$n") || return 1
 [[ "$pid" =~ ^[1-9][0-9]*$ && "$mode" == none ]] || return 1
 hostns=$(readlink /proc/1/ns/net) || return 1
 sandboxns=$(readlink "/proc/$pid/ns/net") || return 1
 [[ "$hostns" =~ ^net:\[[0-9]+\]$ && "$sandboxns" =~ ^net:\[[0-9]+\]$ && "$hostns" != "$sandboxns" ]] || return 1
 echo "Host network namespace separation: PASS"
}
probe(){
 python3 - "$1/socket/runner.sock" "$1/runner.env" <<'PY'
import sys,runpy
sys.argv[2]=open(sys.argv[2]).read().strip().split("=",1)[1]
runpy.run_path("tests/local-sandbox-smoke.py",run_name="__main__")
PY
}
if ! probe "$work" || ! verify_namespace "$name";then
 podman logs --tail 20 "$name" >&2 || true
 echo "Target host sandbox probe failed; do not activate" >&2;exit 1
fi
echo "Target host sandbox probe: PASS"
if [[ "$1" == --probe ]];then exit 0;fi
dir=/opt/a2u/sandbox-runtime
[[ ! -e "$dir" ]] && ! podman container exists a2u-local-sandbox || { echo "Existing sandbox; review manually";exit 1; }
install -d -m 700 "$dir"
install -d -m 700 -o 1001 -g 1001 "$dir/socket"
install -m 600 -o 0 -g 0 /dev/null "$dir/runner.env"
printf 'A2U_LOCAL_SANDBOX_TOKEN=%s\n' "$(openssl rand -hex 32)" > "$dir/runner.env"
[[ "$(stat -c '%a:%u' "$dir/runner.env")" == 600:0 ]]
run_sandbox a2u-local-sandbox "$dir" --restart=unless-stopped
if ! probe "$dir" || ! verify_namespace a2u-local-sandbox;then
 podman stop a2u-local-sandbox >/dev/null || true
 echo "Installed sandbox failed self-test; kept offline for review";exit 1
fi
[[ "$(stat -c '%a:%u' "$dir/runner.env")" == 600:0 ]] || { podman stop a2u-local-sandbox >/dev/null || true; echo "Sandbox credential metadata changed; do not activate"; exit 1; }
echo "Sandbox installed and probed. App and .env have NOT been changed."
echo "After security review, enable A2U_LOCAL_SANDBOX_ENABLED=true and A2U_LOCAL_SANDBOX_APPROVED=true before schema-v7 image upgrade."
