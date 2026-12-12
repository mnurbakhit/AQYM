# Disposable AlmaLinux 8.10 staging certification

Use a separate disposable VM, never the production VPS. No production data or credentials. Match the production provider kernel, cgroup v1, rootful Podman 4.9.4, runc, and absent memory controller as closely as possible. Do not change production boot settings. Install git, podman, restic, python3, openssl, curl and build prerequisites on the disposable VM only. Checkout the exact reviewed candidate with full history. Verify /etc/os-release, uname -r, podman info, /proc/cgroups and findmnt -t cgroup,cgroup2. Require cgroup v1 and no existing /opt/a2u or A2U resources. Run from the repository root on that disposable VM only:

```bash
sudo env GITHUB_ACTIONS=true A2U_PODMAN_TEST=disposable A2U_TEST_SOURCE_SCHEMA=production7 bash tests/runtime-podman.integration.sh
````

The fixture creates and removes its own /opt/a2u and named containers/volumes. Never bypass its guards. Capture exit status and safe PASS/warning lines. This tests direct upgrade, not installed systemd manager refresh or full disaster recovery. Runner and sandbox images are built from candidate source in this fixture; production existing images require a separately reviewed replacement procedure. Paid remote runner requires cgroup v2 on its dedicated host; do not weaken that gate.

## Remaining production gates

The container replacement fixture exercises name switching and recovery with the same immutable image ID. It is not a proof of old-to-new runtime image compatibility. Before a production release, reproduce the actual old runner and sandbox image IDs and container configuration on a separate disposable VM, build distinct candidate images from the reviewed commit, verify all security options and mounts, and rehearse recovery of the retained originals. Never use a mutable tag as the sole rollback identity. Keep the app offline during runtime replacement. Verify queue retention, origin, backup restore, and application readiness before and after recovery. Rehearse the installed systemd manager refresh with the actual old script set and matching units; verify timer recovery on injected failure. Do not run the fixture on production or bypass its guards. No production replacement command is approved by this document.

The revised fixture builds runtime images from audited source aa2e6408629b7bf19faabbdc16489a5316afa900 and asserts distinct image IDs, switches candidate to old-source images and restores retained candidate containers. Old-source builds are not guaranteed to equal deployed image digests. Old-source shutdown warnings may recur during this test. This is not yet a transactional production deployment or failure-injection manager test.
