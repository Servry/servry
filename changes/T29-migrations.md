---
type: added
pr: 28
---
Numbered migrations with a registry: Servry records which migrations ran, refuses to start on a database that is
newer than the code or whose migrations changed, and `node apps/server/src/main.ts migrate-status` shows the state.
Every release passes an upgrade test from the previous release. See `docs/migrations.md`.
