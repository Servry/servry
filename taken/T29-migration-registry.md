# T29 — Migration registry, downgrade protection and upgrade test

status: review
door: Claude (Opus 5.5)
oplevering: Servry 1.0 · milestone production-ready
afhankelijk van: T01

## Goal
An upgrade within a major version works without manual steps (the 1.0 "done when" in [docs/09](../docs/09-doelarchitectuur-en-opleveringen.md)). Servry knows which migrations have run, refuses to start on a database that is newer than the code, and every release proves the upgrade from the previous release.

Today `Store.migrate` only adds tables, columns and indexes from the metadata. It cannot rename, change a type, convert data or clean up, and it records nothing.

## Scope

### Numbered migrations
- The declarative sync from the metadata stays as it is, also for custom tables. Numbered migrations cover what the sync cannot do.
- Each package that owns tables has its own sequence in `src/migrations/`, for example `packages/core/src/migrations/0001-convert-sla-state.ts`, exporting `name` and `async up(store: Store)`. The package registers the list with the platform; no scanning of the file system at runtime.
- Order at start-up: declarative sync, then pending migrations per module in number order. Each migration runs in its own transaction where the dialect allows DDL in a transaction; on MySQL a migration must be safe to run again (document this).
- Forward only: no down migrations. Going back means restoring a backup (T16).

### Registry
- Table `_servry_migration` with `module`, `number`, `name`, `checksum` (SHA-256 of the migration file), `applied_at`, `servry_version`. Primary key `(module, number)`. The SQL works in SQLite, PostgreSQL and MySQL.
- A row is written in the same transaction as the migration where possible, otherwise directly after it.
- Table `_servry_meta` (`key`, `value`) with at least `schema_version` = the highest Servry version that migrated this database.

### Refuse to start, with a clear message
- An applied migration whose checksum differs from the code.
- An applied migration that the code does not know (the database is newer than the code).
- `schema_version` higher than the running version in major or minor (downgrade protection). A lower patch is allowed.
In these cases the server exits with a non-zero code and `/readyz` never reports `ok`. The message names the module, the number and what to do (for example "restore the backup or start version X.Y or later"), and leaks no data.

### Command
- `node apps/server/src/main.ts migrate-status`: lists applied and pending migrations per module and the `schema_version`. Read-only.

### Upgrade test
- `scripts/upgrade-test.ts <previous-tag>`: checks out the previous tag in a temporary `git worktree`, starts it on a fresh database with demo data, stops it, starts the current code on the same database, and runs smoke tests through the REST API (records readable with the same permissions, timeline intact, SLA state intact, outbox continues).
- Run it with SQLite on the exact release commit in the [T28 release workflow](T28-release-pipeline.md). T28 can build and dry-run in parallel, but publishing release artifacts requires a passing result for that commit. PostgreSQL and MySQL join once the T04 test matrix exists.
- Until there is a previous release, the test uses commit `cb0c014` on `main` as the baseline.

### Documentation
- Section "Writing a migration" in `docs/releasing.md` (or a new `docs/migrations.md` if T28 is not merged yet):
  - expand, then contract: a minor release only adds, and writes both old and new forms when needed, so that two replicas of different versions can run side by side (T05); renaming and removing only in the next major;
  - upgrade path: from any version within a major directly to any later one; to a new major only from the last minor of the previous major.

## Acceptance criteria
- Tests (`node:test`, SQLite; PostgreSQL and MySQL once T04 is done) for: pending migrations run once and in order; a second start runs nothing; checksum mismatch refuses to start; unknown migration refuses to start; higher `schema_version` refuses to start; lower patch starts; `migrate-status` output.
- `scripts/upgrade-test.ts` passes against the baseline commit.
- `npm test` and `npm run regels` are green; no npm dependencies.
- A file in `changes/` (if T28 is merged).

## Not in scope
- Locking so that only one replica migrates at a time: T05 builds that around this registry.
- Data import from other products.
