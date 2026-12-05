# PostgreSQL client

T04 can import `createPostgresDriver(url, dialect, options)` from `index.ts`. Pass the PostgreSQL dialect from the storage layer. Use `acquire()` for one session, always call `release()` in a `finally` and close the pool with `close()`.

For example `postgres://servry@localhost:5432/servry?sslmode=verify-full&schema=public`. Supply the password through the `password` option or `PGPASSWORD`. Use `ca` to pass the PEM content of your own CA. By default TLS verifies both the certificate chain and the host name. The explicit mode `require` encrypts without an identity check. The mode `disable` is limited to loopback.

The default pool has at most ten connections and a wait of ten seconds. `max`, `acquireTimeout` and `operationTimeout` set the size, the wait and the time limit per operation. Times are in milliseconds. An open or failed transaction on release closes the connection. After a connection error the next request opens a new session.

From the repository, run `node --test packages/core/src/db/postgres/client.test.ts`. With `SERVRY_TEST_POSTGRES_URL`, `PGPASSWORD` and optionally `SERVRY_TEST_POSTGRES_CA` (a file path) the integration test runs too. Use a test database with SCRAM, TLS and permission for temporary tables. The test ends its own backend to check recovery after a lost connection.
