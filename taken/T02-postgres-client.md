# T02 — PostgreSQL client (own implementation of the protocol)

status: klaar
door: ChatGPT
oplevering: Servry 1.0 · milestone production-ready
afhankelijk van: — (can run in parallel with T01)

## Goal
An own client for the PostgreSQL protocol (version 3), without npm packages, that implements the interface from T01 (`DbConnection`, `PooledConnection`, `DbDriver`). This client is the foundation of the simple variant and of the PostgreSQL connector (including CloudNativePG, YugabyteDB and managed services).

## Scope
- Folder: `packages/core/src/db/postgres/`. Touches no other files, so it can run in parallel with T01. Copy the types from T01 literally if T01 is not merged yet.
- **Connection:** `node:net`; TLS through `SSLRequest` and `node:tls`, by default with certificate and host name verification (`sslmode` `disable`, `require`, `verify-full`; default `verify-full`, `disable` only for local use).
- **Authentication:** SCRAM-SHA-256 (RFC 5802/7677, with `node:crypto`), `trust`, and a cleartext password only over TLS. MD5 is refused with a clear message.
- **Queries:** the extended query protocol (Parse, Bind, Describe, Execute, Sync) with parameters; never paste values into the SQL. Placeholders `$1..$n` (the dialect translates `?` in T04).
- **Results** in text format, converted by type OID: `int2`/`int4` → number, `int8` → number (or string if it does not fit safely), `float4`/`float8` → number, `bool` → boolean, `numeric` → string, text and JSON → string, `bytea` → Uint8Array, NULL → null. `affected` from the CommandComplete tag.
- **Errors:** an ErrorResponse becomes an `Error` with `code` (SQLSTATE), `severity` and `detail`; `retryable: true` for `40001` and `40P01`. Never sensitive data in the message.
- **Pool:** maximum number of connections, a queue with a timeout, idle connections `unref()`ed (so tests and the process do not hang), broken connections discarded and rebuilt (also after a CloudNativePG failover).
- **Options** from a URL (`postgres://user@host:5432/db?sslmode=verify-full&schema=...`); the password comes from a separate option or environment variable, never from logs.
- Set `search_path` when `schema` is given; `application_name=servry`.

## Acceptance criteria
- Unit tests with a fake server in `node:net` for: startup, SCRAM (test vectors from RFC 7677), extended query, error handling and type conversion.
- **Fuzz tests:** random and broken messages from the server do not make the client crash or hang; every failure ends in a clean `Error`.
- Integration tests against a real PostgreSQL when `SERVRY_TEST_POSTGRES_URL` is set (skipped otherwise): connect with SCRAM, TLS with an own CA, queries with parameters, a transaction with a savepoint, pool behaviour.
- No npm dependencies.

## Not in scope
- No dialect, migrations or connection to `Store` (that is T04).
- No COPY, LISTEN/NOTIFY or binary results (later, if needed).
