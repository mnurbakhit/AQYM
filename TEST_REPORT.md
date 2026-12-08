# A2U v2.1 validation — 2026-12-08

## Verified results

Source revision: `205cacfffbe80644fec205dbc6eae1a20791082d`.
GitHub Actions: https://github.com/mnurbakhit/AQYM/actions/runs/48068441424

All four jobs completed successfully:
- unit: runner bridge tests, shell syntax, runner JavaScript syntax.
- wasm: dependency installation and actual QuickJS-WASM execution tests.
- app-postgres: frozen Bun dependency installation, lint, frontend build, PostgreSQL integration, legacy seven-table migration fixture, application readiness.
- image: production Docker image build, separate PostgreSQL migration/admin and runtime roles, application startup and restart.

Earlier successful runs: 48067600041 and 48068199386.
The latest migration fixture tests synthetic data, not a copy of the user's production database. The Docker restart test is not a Podman/cgroup-v1 compatibility certification.

## Release gates and limitations

This is a private staging/review candidate, not a production-certified release.

- No VPS deployment, kernel, GRUB, cgroup, firewall, existing application, or main-branch changes were made.
- Compatibility mode avoids mandatory memory-cgroup limits; it cannot enforce a host-wide RAM quota where the kernel lacks the memory controller.
- The optional QuickJS-WASM runner is disabled by default and intended only for explicitly trusted administrators. Public/multi-tenant arbitrary-code isolation has not been validated. Guest heap and timeout limits are not equivalent to host process isolation.
- PostgreSQL migration is explicit and tested on fixtures; test on a disposable copy and back up real data before any migration.
- Restic backup, isolated restore, and release/rollback scripts pass shell syntax checks; a live end-to-end recovery rehearsal remains required. Automatic rollback is same-schema only.
- Direct Google OIDC is implemented but needs a real provider credential/login test and a reviewed existing-account migration/recovery plan. Firebase remains optional.
- Job fencing and transactional schedule/payment enqueue are implemented; external side effects are not exactly-once. Uncertain jobs are quarantined, not blindly retried. Full cancellation during external API requests and comprehensive SSRF/tenant security auditing remain open.
- Browser arbitrary JavaScript expressions are deliberately no longer evaluated in the main browser context. Unsupported expressions must be converted to supported expressions or trusted Code Nodes.
- Podman/AlmaLinux 8.10/cgroup-v1 preflight and staged install on the actual VPS remain untested. Do not switch kernel or cgroup versions for this candidate.

Deployment instructions: [VPS_DEPLOYMENT_GUIDE.md](deploy/VPS_DEPLOYMENT_GUIDE.md).
