---
type: added
pr: 69
breaking: false
---
"My work" and group queues: `GET /api/work?view=mine|unassigned|group:<id>` lists open work items across every table that declares them (cases for now), sorted by deadline, with each table's own read permissions. The web workspace has a "My work" page with a tab per group. Module authors declare work items with `task` in a table definition; see docs/03-architecture.md.
