# A2U v2.1 draft validation
- Branch creation and commits: PASS (GitHub API confirmed).
- Production build, PostgreSQL, Podman, migration, authentication, runner execution, sandbox, backup/restore, load tests: NOT TESTED in authoring environment.
- npm registry dependency lookup: FAIL (DNS EAI_AGAIN).
- Node syntax and shell syntax checks to be performed separately if source materialization is available.
- Main and production server untouched.
- Release blockers: secure public runner, direct OAuth, migration verification, queue fencing/atomicity, credential settings, authenticated backups and tested rollback. Not production-ready.
