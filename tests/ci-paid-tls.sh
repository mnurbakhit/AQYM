#!/usr/bin/env bash
# Ephemeral CI-only certificates. Never copy these to a deployment.
set -euo pipefail
umask 077
[[ "${GITHUB_ACTIONS:-}" == true ]] || exit 1
dir=/tmp/a2u-paid-ci-tls
mkdir -p "$dir/server" "$dir/client"
cd "$dir"
for kind in server client;do
 openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=CI $kind CA" -keyout "$kind-ca.key" -out "$kind-ca.pem" >/dev/null 2>&1
done
openssl req -newkey rsa:2048 -nodes -subj /CN=a2u-paid-runner -keyout server/server-key.pem -out server.csr >/dev/null 2>&1
printf 'subjectAltName=DNS:a2u-paid-runner\nextendedKeyUsage=serverAuth\n' > server.ext
openssl x509 -req -in server.csr -CA server-ca.pem -CAkey server-ca.key -CAcreateserial -days 1 -extfile server.ext -out server/server.pem >/dev/null 2>&1
openssl req -newkey rsa:2048 -nodes -subj /CN=a2u-ci-app -keyout client/client-key.pem -out client.csr >/dev/null 2>&1
printf 'extendedKeyUsage=clientAuth\n' > client.ext
openssl x509 -req -in client.csr -CA client-ca.pem -CAkey client-ca.key -CAcreateserial -days 1 -extfile client.ext -out client/client.pem >/dev/null 2>&1
cp server-ca.pem client/server-ca.pem
cp client-ca.pem server/client-ca.pem
# CI containers use UID 1000; disposable files only.
chmod 755 "$dir" "$dir/server" "$dir/client"
chmod 644 "$dir"/server/*.pem "$dir"/client/*.pem
