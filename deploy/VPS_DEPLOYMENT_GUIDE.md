# A2U v2.1 — private staging candidate
Do not install on production until this draft PR is reviewed and tested. No host kernel, cgroup, GRUB, firewall, Apache or unrelated containers are modified automatically.
## Preflight
Use a dedicated disposable VPS or VM first. Rootful Podman and podman-compose must already exist. Use read-only GitHub deploy credentials, never paste tokens into shell history.
```sh
git clone --branch feature/a2u-vps-wasm https://github.com/mnurbakhit/AQYM.git /opt/a2u
cd /opt/a2u
sudo bash deploy/scripts/preflight.sh compatibility
```
Compatibility mode has no kernel memory isolation, so only private trusted staging. Hardened mode additionally requires cgroup v2 and functioning controllers; check actual enforcement. Neither mode changes boot configuration.
## Fresh installation (only after disposable test)
```sh
sudo bash deploy/scripts/install.sh
sudo bash deploy/scripts/verify.sh
```
Fixed resource names: a2u-app, a2u-postgres, a2u-worker, a2u-scheduler, a2u-net. Port 3100 bound to loopback. PostgreSQL only; no mandatory Redis. Existing installations are refused, not adopted. App and DB start first; worker and scheduler are intentionally not started. Keep code execution and payment automation disabled. Use SSH tunnel: ssh -N -L 3100:127.0.0.1:3100 USER@SERVER. Cookie behavior requires HTTPS for production; use approved private TLS staging before testing login.
## Authentication and data
Native email/password works independently of Firebase in principle; test before release. Firebase is optional, disabled by default; existing Google-only users must have a secure account recovery plan before transition. Direct OAuth is not implemented. No automatic legacy data import: use a backup and isolated migration test. The workspace payload mapping is corrected but full migration is not yet verified.
## Lifecycle
```sh
sudo bash deploy/scripts/start.sh
sudo bash deploy/scripts/stop.sh
sudo bash deploy/scripts/verify.sh
```
Systemd unit is for /opt/a2u and rootful Podman; enable only after manual startup testing. Existing Apache sites remain untouched. The example vhost is private by default. Verify ACME path and certificates before installing it, then configtest before reload; never overwrite existing files.
## Backup and recovery
Run backup.sh only after verifying the correct A2U database and an independent backup passphrase. Store the passphrase and database/credential encryption keys securely offsite. Current backup is CBC plus checksum, not authenticated encryption. Restic offsite is optional. Do not rely on this as sole backup. Restore/update/rollback scripts deliberately refuse destructive or unverified operations. To test recovery, verify checksum, decrypt into a protected temporary directory, inspect archive members, and restore postgres.dump into a disposable isolated PostgreSQL instance; verify record counts and credential decryption. Never use --clean on live database. Do not publish or migrate existing production data until recovery is tested.
## JavaScript
See execution-runner/README.md. Experimental trusted staging only; not installed or enabled by default. No cgroup v2 dependency at WASM runtime level. Public sandbox security, pinned runner transitive lock, frontend expressions and remote integration remain unverified.
