# MySQL client

T04 can import `createMysqlDriver(url, dialect, options)` from `index.ts`. Pass the MySQL dialect from the storage layer. Use one connection from `acquire()` for the whole transaction and return it with `release()` in a `finally`. Close the pool with `close()`.

For example `mysql://servry@localhost:3306/servry?ssl-mode=verify-identity`. Supply the password through the `password` option or `MYSQL_PWD`. Pass your own CA as PEM content through `ca`. By default the client verifies the certificate chain and the host name. With `required` the connection is only encrypted. With `disabled` the session runs without TLS. In that last case a full SHA-2 authentication is only allowed when `allowPublicKeyRetrieval` is explicitly on. An RSA key retrieved this way does not prove the identity of the server.

SQL with values only uses prepared statements. Each session keeps at most 256 statements (`statementCacheSize`). MySQL accepts some transaction commands only as text commands. For those the client only recognises `BEGIN`, `START TRANSACTION` and savepoint commands with one simple SQL identifier. The static session settings use the same text protocol.

The default pool has at most ten connections and a wait of ten seconds. `max`, `acquireTimeout` and `operationTimeout` set the size, the wait and the time limit per operation. Times are in milliseconds. The pool closes a connection that is released with an open transaction or with autocommit turned off.

From the repository, run `node --test packages/core/src/db/mysql/client.test.ts`. With `SERVRY_TEST_MYSQL_URL`, `MYSQL_PWD` and optionally `SERVRY_TEST_MYSQL_CA` (a file path) the integration test runs too. Use a test database with TLS, a `caching_sha2_password` account and permission for temporary tables. The packet test sends more than 16 MiB and needs a matching `max_allowed_packet` (for example the MySQL 8.4 default of 64 MiB).
