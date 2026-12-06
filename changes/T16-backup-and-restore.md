---
type: added
pr: 62
breaking: false
---
Backup and restore for every installation, described in the new operations chapter (`docs/operations.md`). With CloudNativePG, the Helm chart can archive WAL and take scheduled base backups to S3-compatible object storage through the Barman Cloud Plugin (`database.simple.backup`), and create the database from such a backup at a chosen point in time (`database.simple.recovery`). `node apps/server/src/cli.ts backup <file>` makes a consistent copy of a SQLite database. After a restore, events can be delivered again with the same CloudEvents `id`, so consumers should deduplicate on it.
