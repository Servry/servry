---
type: fixed
pr: 0
breaking: false
---
SQLite: a transaction now takes the write lock at its start (`BEGIN IMMEDIATE`) and waits for it up to the busy timeout. Before, a second process writing to the same database file, such as `cli.ts create-admin` right after the server started, could fail at once with "database is locked". PostgreSQL and MySQL are unchanged.
