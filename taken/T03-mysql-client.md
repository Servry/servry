# T03 — MySQL client (own implementation of the protocol)

status: klaar
door: ChatGPT
oplevering: Servry 1.0 · milestone production-ready
afhankelijk van: — (can run in parallel with T01 and T02)

## Goal
An own client for the MySQL protocol, without npm packages, that implements the interface from T01. For the MySQL family: MySQL 8 and later, MariaDB, Vitess and TiDB.

## Scope
- Folder: `packages/core/src/db/mysql/`. Touches no other files.
- **Handshake v10** with capability flags, including `CLIENT_SSL`, `CLIENT_PROTOCOL_41`, `CLIENT_SECURE_CONNECTION`, `CLIENT_PLUGIN_AUTH`, `CLIENT_FOUND_ROWS` (so that `affected` is the number of matched rows) and `CLIENT_DEPRECATE_EOF`.
- **TLS** through `node:tls`, by default with certificate and host name verification (`ssl-mode` `disabled`, `required`, `verify-identity`; default `verify-identity`).
- **Authentication:**
  - `caching_sha2_password` (the default in MySQL 8 and later): fast authentication, and full authentication with the password over TLS. Without TLS only through the server's public RSA key (RSA-OAEP with `node:crypto`) when that is explicitly turned on;
  - `mysql_native_password` (MariaDB and older installations);
  - the request to switch authentication method (auth switch);
  - MariaDB `client_ed25519` is out of scope: give a clear message.
- **Queries through prepared statements** (COM_STMT_PREPARE, COM_STMT_EXECUTE) with the binary protocol: integers as LONGLONG, other numbers as DOUBLE, text as VAR_STRING, bytes as BLOB, NULL through the bitmap. A bounded cache per connection (LRU, for example 256) with COM_STMT_CLOSE on eviction.
- **Results** converted from binary: integers → number (or string if it does not fit safely), FLOAT/DOUBLE → number, DECIMAL → string, text → string (utf8mb4), binary columns → Uint8Array, NULL → null. `affected` and `insertId` from the OK packet.
- **Session:** `SET NAMES utf8mb4 COLLATE utf8mb4_bin` and a strict `sql_mode`.
- **Errors:** an ERR packet becomes an `Error` with `code` (a number) and `sqlState`; `retryable: true` for a deadlock (1213) and a lock wait timeout (1205).
- **Pool:** as in T02 (maximum, queue, `unref()` when idle, broken connections replaced).
- Split and join packets larger than 16 MB according to the protocol.

## Acceptance criteria
- Unit tests with a fake server for the handshake, both authentication methods, prepared statements, type conversion and errors.
- **Fuzz tests** on packet reading: no crash, no hang.
- Integration tests against a real MySQL when `SERVRY_TEST_MYSQL_URL` is set: `caching_sha2_password` over TLS, queries with parameters, a transaction with a savepoint, `affected` and `insertId`.
- No npm dependencies.

## Not in scope
- No dialect or connection to `Store` (T04).
- No support for `LOAD DATA`, multiple result sets or compression.
