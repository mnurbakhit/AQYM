# Disposable AlmaLinux 8.10 staging certification

Use a separate disposable VM, never the production VPS. No production data or credentials. Match the production provider kernel, cgroup v1, rootful Podman 4.9.4, runc, and absent memory controller as closely as possible. Do not change production boot settings. Install git, podman, restic, python3, openssl, curl and build prerequisites on the disposable VM only. Checkout the exact reviewed candidate with full history. Verify /etc/os-release, uname -r, podman info, /proc/cgroups and findmnt -t cgroup,cgroup2. Require cgroup v1 and no existing /opt/a2u or A2U resources. Run from the repository root on that disposable VM only:

```bash
sudo env GITHUB_ACTIONS=true A2U_PODMAN_TEST=disposable A2U_TEST_SOURCE_SCHEMA=production7 bash tests/runtime-podman.integration.sh
````

The fixture creates and removes its own /opt/a2u and named containers/volumes. Never bypass its guards. Capture exit status and safe PASS/warning lines. This tests direct upgrade, not installed systemd manager refresh or full disaster recovery. Runner and sandbox images are built from candidate source in this fixture; production existing images require a separately reviewed replacement procedure. Paid remote runner requires cgroup v2 on its dedicated host; do not weaken that gate.
