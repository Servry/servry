# T01 — Asynchronous storage layer with dialects

status: klaar
door: Claude (branch claude/project-thread-21tuh2)
oplevering: Servry 1.0 · milestone production-ready
afhankelijk van: —

## Goal
Besides SQLite, the storage layer supports PostgreSQL and MySQL ([decision 10](../docs/06-risicos-en-beslissingen.md)). Database drivers are asynchronous, so the storage layer and everything that relies on it becomes `async`. This task does that with SQLite only, so that T02, T03 and T04 can build on it afterwards.

## Context
- All SQL now goes through the `Store` class in `packages/core/src/db.ts`, synchronously on `node:sqlite`.
- Synchronous use is in: `records.ts`, `access/engine.ts`, `access/compile.ts` (`$can` loads records), `platform.ts`, `events.ts`, `metrics.ts`, `ops.ts`, `http.ts`, `core-module.ts`, `case-management` (hooks, computed fields, metrics, seed, subject enricher), `crm-connectors` (sync, routes), `apps/server` (app, main, cli) and all tests.

## Design (follow this)
1. **Interface per connection**, which T02 and T03 also implement (`packages/core/src/db/types.ts`):
   ```ts
   export type SqlValue = string | number | bigint | null | Uint8Array;
   export interface QueryResult { rows: Row[]; affected: number; insertId?: number }
   export interface DbConnection { query(sql: string, params?: SqlValue[]): Promise<QueryResult>; }
   export interface PooledConnection extends DbConnection { release(): void; }
   export interface DbDriver { readonly dialect: Dialect; acquire(): Promise<PooledConnection>; close(): Promise<void>; }
   ```
2. **`Store` becomes asynchronous** (`all`, `get`, `run`, `exec`, `transaction`, `migrate`, `nextSequence`, `ping`, `close`). The SQL in the code stays written with `?` and `"identifiers"`; the dialect translates (see 4).
3. **Transactions through `AsyncLocalStorage`:** `transaction(fn)` takes one connection, runs `BEGIN`, and every query inside `fn` (also in hooks) goes through that connection. Nested transactions become savepoints (`SAVEPOINT sp_n`, `RELEASE SAVEPOINT sp_n`, `ROLLBACK TO SAVEPOINT sp_n`). An error with `retryable: true` (serialization conflict, deadlock) is retried at the top level at most 3 times.
4. **Dialect** (`packages/core/src/db/dialects.ts`), for now only SQLite in full; PostgreSQL and MySQL follow in T04. The dialect decides: column types, translation of the SQL, case-insensitive search, introspection of columns, indexes, "insert or ignore" and sequence numbers.
5. **SQLite driver** (`packages/core/src/db/sqlite.ts`) with one connection behind a mutex: whoever holds the connection (also for a whole transaction) keeps it until `release()`. Otherwise concurrent requests run through each other's transaction.
6. **Search:** `LIKE ... ESCAPE '!'` (not `'\'`, which does not work in MySQL) and escape `!`, `%` and `_` with `!`.
7. **Internal tables** (`_timeline`, `_sequence`, `_outbox`, new `_lease`) are created through one function with abstract column kinds (`autoid`, `key`, `text`, `bigint`, `bool`, `double`), so that T04 only has to add the translation per dialect. `events.ts` therefore no longer creates its own table.
8. **`Platform.create(opts)`** (async) replaces `new Platform(...)`: first build the schema and policies, then migrate, the system user and `onReady`. `opts.db` may be a path, `:memory:` or later a URL.
9. **Async allowed in extension points:** hooks, subject enrichers, `seed`, `onReady`, route handlers, computed fields (`compute` and `ctx.lookup` return a Promise) and metrics collectors (`collect()` and `render()` become async; so do the OTLP export and `/metrics`).
10. **Access engine:** `sqlFilter`, `queryableFields` and compiling to SQL stay synchronous. Everything that evaluates a record (`canRow`, `canId`, `canCreate`, `canUpdateTo`, `readableFields` with a record, `writableFields`, `explain`, `evaluate`, `trace`) becomes async.
11. **`events.withoutEvents`** uses `AsyncLocalStorage` instead of a counter, so that suppression does not leak into concurrent requests.

## Acceptance criteria
- All existing tests are converted and green; behaviour is unchanged.
- New tests: concurrent transactions on SQLite do not interleave; a nested transaction that fails rolls back only its own part; `withoutEvents` does not leak into a concurrent transaction.
- `grep -rn "DatabaseSync" packages apps` only finds `db/sqlite.ts`.
- No npm dependencies.

## Not in scope
- No PostgreSQL or MySQL code (T02, T03, T04).
- No changes to the access-control model itself or to the API.
