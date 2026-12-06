# T16 — Backup and restore

status: review
owner: Claude
release: Servry 1.0 · milestone production-ready
depends on: T07

## Goal
For every way of setting up Servry there is a tested, documented backup and restore procedure.

## Scope
- **Simple in Kubernetes:** CloudNativePG backups to S3-compatible storage (scheduled backups, point-in-time recovery) through Helm values.
- **Simple with Compose:** a `pg_dump` example and restore.
- **SQLite (for trying):** `servry backup <file>` through `VACUUM INTO`.
- **Connector variant:** describe that the owner of the database is responsible, and what Servry needs.
- **After a restore:** events in the outbox can be sent again; describe that consumers must deduplicate on `id`.

## Acceptance criteria
- Every procedure has really been carried out at least once (describe how in the pull request).
- Documentation in a new operations chapter.
