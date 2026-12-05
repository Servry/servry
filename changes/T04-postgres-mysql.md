---
type: added
pr: 22
---
PostgreSQL (14 and later) and MySQL (8.0.17 and later) as databases, next to SQLite. Choose the database with
`SERVRY_DB_URL`; the password comes from `SERVRY_DB_PASSWORD` or `SERVRY_DB_PASSWORD_FILE`. The whole test suite
runs against each of them.
