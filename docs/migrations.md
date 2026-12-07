# Database migrations and upgrades

An upgrade within a major version works without manual steps: start the new version on the existing database and it brings the database up to date. This page explains how that works, how to write a migration, and how every release proves the upgrade from the previous one ([T29](../tasks/T29-migration-registry.md)).

## How a database is brought up to date

At every start, before it accepts requests, Servry:

1. **Checks the migration registry**, read-only, and refuses to start on a database that is newer than the code (see [Refusing to start](#refusing-to-start)). A refused database is left exactly as it was: nothing is created or changed, and on SQLite not even the journal mode.
2. **Runs the declarative sync** (`Store.migrate`): it creates missing tables, columns and indexes from the metadata of the loaded modules, including custom tables. It only adds; it never renames, changes or removes anything.
3. **Runs the pending numbered migrations**, module by module in dependency order (`core` first) and per module in number order, and records each one.
4. **Raises `schema_version`** to the running version. It never lowers it.

Migrations only go forward. There are no down migrations: going back to an older version means restoring the backup made before the upgrade ([T16](../tasks/T16-backup-and-restore.md)).

With several replicas on PostgreSQL or MySQL, replicas that start at the same time migrate one at a time, under a database lock ([T05](../tasks/T05-multiple-replicas.md)). The others wait for it and find the database up to date. SQLite has no such lock and runs one replica.

## The registry

| Table | Columns | Purpose |
|---|---|---|
| `_servry_migration` | `module`, `number`, `name`, `checksum`, `applied_at`, `servry_version`; primary key `(module, number)` | One row per applied migration. `checksum` is the SHA-256 of the migration file (line endings normalised), `servry_version` the Servry version that applied it. |
| `_servry_meta` | `key`, `value` | `schema_version`: the highest Servry version that migrated this database. |

Both tables work on SQLite, PostgreSQL and MySQL, like all of Servry's SQL.

## Refusing to start

Servry exits with a non-zero exit code, and `/readyz` never reports `ok`, when:

- an applied migration's checksum differs from the migration file in the code (a released migration was changed);
- the database has an applied migration that the code does not know (the database is newer than the code);
- `schema_version` is higher than the running version in major or minor. A lower patch version is allowed, so `1.4.0` starts on a database that `1.4.2` migrated, but `1.3.x` does not.

The message names the module, the number and what to do, for example: "Start Servry 1.4 or later, or restore the backup made before the upgrade." It contains no data from the database.

Applied migrations of a module that the installation no longer loads do not block start-up; `migrate-status` lists them.

## `migrate-status`

```sh
node apps/server/src/main.ts migrate-status          # text
node apps/server/src/main.ts migrate-status --json   # for scripts
```

Lists the applied and pending migrations per module and the database's `schema_version`, and says whether this version may start. It uses the same database settings as the server (`SERVRY_DB_URL` or `SERVRY_DB`) and is read-only: it creates and changes nothing. On SQLite it opens the file read-only, so even the journal mode stays as it is. Exit code 0 when Servry can start (pending migrations run at the next start), 1 when it would refuse, 2 on a usage or connection error.

In Kubernetes: `kubectl exec deploy/<name> -- node apps/server/src/main.ts migrate-status`.

## Writing a migration

Use a numbered migration only for what the declarative sync cannot do: renaming, changing a type, converting or moving data, or cleaning up. A new table, field or index needs no migration; adding it to the metadata is enough.

Each package that owns tables keeps its own sequence in `src/migrations/`:

```text
packages/case-management/src/migrations/
  index.ts                     the list, in number order
  0001-split-contact-name.ts   one file per migration
```

A migration file exports a `name` and `async up(store)`:

```ts
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Store } from '@servry/core';

export const name = 'split-contact-name';

export async function up(store: Store): Promise<void> {
  await store.run(`UPDATE "contact" SET "first_name" = ? WHERE "first_name" IS NULL`, ['']);
}
```

and `index.ts` lists it with `defineMigration`, which takes the number from the file name and the checksum from the file:

```ts
import { defineMigration, type Migration } from '@servry/core';
import * as m0001 from './0001-split-contact-name.ts';

export const migrations: Migration[] = [defineMigration(new URL('./0001-split-contact-name.ts', import.meta.url), m0001)];
```

The module passes the list as `migrations` in its `ServryModule`. Nothing scans the file system at runtime.

Rules:

- **Number without gaps**, starting at `0001`, and list the migrations in order. Servry refuses a list with gaps or duplicates.
- **Never change a released migration.** Its checksum is in every database it ran on; a change makes those installations refuse to start. Fix a mistake with a new migration.
- **Write portable SQL** through the `Store`, with `?` parameters and `"double-quoted"` identifiers, so it runs on SQLite, PostgreSQL and MySQL. Test it on all three (`npm test`, `npm run test:postgres`, `npm run test:mysql`).
- **The declarative sync has already run**, so every table and column of the current metadata exists when `up` runs.
- **Transactions:** on SQLite and PostgreSQL each migration runs in its own transaction together with its registry row, so a failing migration leaves nothing behind and runs again at the next start. MySQL commits DDL implicitly, so there a migration runs without a transaction and its row is written directly after it. **A migration must therefore be safe to run again** (idempotent): check before you convert, for example `WHERE "new_column" IS NULL`.
- **A migration works on the `Store`**, not through `RecordService`: it is a system process at start-up that changes stored data directly, outside the access-control model, and it emits no events. If consumers must learn about the change, call it out in the change file and the pull request.

### Expand, then contract

A minor release only adds. When a field changes shape, the minor release adds the new form and writes both the old and the new form, so that two replicas of different versions can run side by side during a rolling upgrade ([T05](../tasks/T05-multiple-replicas.md)) and REST and CloudEvents consumers keep working. Renaming or removing the old form waits for the next major release.

### No data loss

Installations hold data in every field that a release has shipped. Three safeguards keep a schema change from losing it:

1. **The declarative sync only adds.** It never drops, renames or retypes a column, so stored data stays in the database even when the code stops using it.
2. **The schema contract** (`scripts/schema-contract.json`, checked by `scripts/schema-contract.test.ts` in `npm test`, so in every pull request) lists every stored field of every module with its type, reference target and choice values. The test fails when the code:
   - drops a field or a whole table;
   - changes a field's type or reference target;
   - drops a choice value that records may still hold.

   Such a change passes only when the contract lists it under `retired` with the numbered migration that carries the data over and a reason:

   ```json
   { "table": "contact", "field": "full_name", "change": "removed", "migration": "case-management:0001", "reason": "split into first_name and last_name by 0001" }
   ```

   `change` is `removed`, `type` or `choice:<value>`. The migration must exist in the module's list. New tables, fields and choice values are recorded with `node scripts/schema-contract.ts --write`, which only adds and refuses to drop anything that `retired` does not explain. A change to the contract file shows up in the pull request diff, so a reviewer sees every retirement.
3. **The upgrade test** (below) runs on every release. It upgrades a database of the previous release that holds demo data and changes made through the API, then checks that every user still reads the same records with the same values, timelines and SLA state.

Together with [expand, then contract](#expand-then-contract), a rename or type change therefore goes like this:

1. A minor release adds the new field and a migration that copies the data. The code writes both fields.
2. The next major release stops using the old field, with an entry under `retired` that names the copying migration.

### Upgrade path

- Within a major version, from any version directly to any later one: `1.0.3` → `1.6.0` runs every migration in between.
- To a new major version only from the last minor of the previous major: first `1.x` latest, then `2.0`.

## The upgrade test

```sh
npm ci
node scripts/upgrade-test.ts <previous-tag-or-commit>
```

The script checks out the previous release in a temporary `git worktree`, starts it on a fresh database with demo data, makes changes through the REST API and leaves one event undelivered in the outbox. It stops it, starts the current code on the same database, and checks through the REST API that:

- every demo user reads the same records with the same values (new fields may be added), with the same table access to the fields that existed before;
- the SLA state of every case (deadline and target) and every case timeline are intact;
- the event left in the outbox is delivered and new changes still produce events, without duplicates;
- `migrate-status` reports the database as up to date.

It needs the full git history (in CI: `actions/checkout` with `fetch-depth: 0`) and exits with 0 when the upgrade works. It uses SQLite by default. With `SERVRY_DB_URL` (and `SERVRY_DB_PASSWORD`, `SERVRY_DB_CA_FILE`) set, both versions use that database instead; use an empty, disposable one, and a previous release that supports it (PostgreSQL and MySQL from commit `e1810fc` on). `--keep` keeps the temporary directory for inspection.

The [release workflow](../tasks/T28-release-pipeline.md) runs it with SQLite on the exact release commit against the previous release tag; publishing requires a pass. Until the first release, the baseline is commit `cb0c014` on `main`.
