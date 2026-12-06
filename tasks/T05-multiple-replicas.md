# T05 — Multiple replicas: locking for the outbox and migrations

status: review
owner: Claude
release: Servry 1.0 · milestone production-ready
depends on: T04, T29

## Goal
With PostgreSQL or MySQL, several Servry pods can run at the same time.

## Scope
- **Outbox dispatcher:** only one replica delivers at a time, so the order is preserved. Use a lease in the `_lease` table (`name`, `owner`, `until`): a replica takes or renews the lease with one `UPDATE ... WHERE owner = ? OR until < ?`; this works in every dialect.
- **Migrations:** when several replicas start at the same time, one migrates at a time (`pg_advisory_lock` in PostgreSQL, `GET_LOCK` in MySQL, on one fixed connection).
- **Helm:** allow more than one replica as soon as the database is not SQLite (`RollingUpdate`, PodDisruptionBudget). With SQLite the chart keeps refusing.
- Readiness reports `ok` only after a successful migration.

## Acceptance criteria
- A test with two platforms on the same database: only one delivers, and after the first stops, the second takes over within the lease duration.
- A test: two concurrent migrations finish without errors and with one schema.
- `helm lint` green; docs/08 updated.
