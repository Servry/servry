# T17 — Queues and "my work" across modules

status: open
door: —
oplevering: Servry 1.0 · milestone workspace and channels
afhankelijk van: T01

## Goal
One "my work" list and queues per group, across all tables with work items (cases now; later incidents, work orders), sorted by SLA.

## Design
- A table declares in its definition that it holds work items, with a mapping to shared fields: `task: { assignedTo, group, priority, status, due, open: [...] }`.
- The core builds the list as a `UNION ALL` of queries filtered per table, each with that table's **own permission filter** (`sqlFilter`). That way the permissions are always right and no copy of the data is needed.
- API: `GET /api/work?view=mine|group:<id>|unassigned` with paging and sorting on `due`.

## Scope
- Declare the shared fields in `case`.
- API and tests.
- Web interface: a "My work" view and queues per group.

## Acceptance criteria
- Tests: someone only sees work items they may read; sorting by deadline; an empty group.
- A performance test with 100,000 cases: p95 under 1 second on SQLite and PostgreSQL.
