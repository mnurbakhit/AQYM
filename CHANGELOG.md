# A2U v2.1 — Self-Hosted & WASM staging candidate

- PostgreSQL schema v5, explicit legacy migration and least-privilege runtime role.
- Native authentication, optional Firebase and direct Google OIDC.
- Encrypted platform integration credentials.
- Transactional scheduling and payment dispatch; worker lease fencing.
- Optional administrator-only QuickJS-WASM JavaScript runner with input/output limits, watchdog and authenticated bridge.
- Removal of arbitrary browser-context JavaScript evaluation.
- Isolated deployment, cgroup-v1 compatibility configuration, optional hardened configuration.
- Authenticated Restic backups, isolated restore, same-schema update/rollback.
- Automated unit, WASM, PostgreSQL, migration and image/restart checks.

See TEST_REPORT.md for verified results and outstanding release gates.
