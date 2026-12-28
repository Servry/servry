# T41 — Relations and impact analysis

status: open
owner: —
release: Servry 2.0 · service assurance, phase 0
depends on: T39

## Goal
Servry knows what a service depends on and works out which services and customers an outage affects.

## Scope
- The tables `ci_relation` and `ci_relation_type`, with the relation types of `spec/service-model/v1/` seeded as configuration, and validation against their allowed class pairs and limits.
- Impact analysis with recursive CTEs on SQLite, PostgreSQL and MySQL, with a depth limit and cycle protection.
- A REST endpoint that returns the affected services, accounts and contacts, filtered by the permissions of the caller.
- Demo data: a telecom scenario where an access line outage reaches consumer service instances.

## Acceptance criteria
- Tests on all three databases: impact from a resource to service instances and their customers, a cycle, and the depth limit.
- A caller never learns of a customer or service they may not see, also not through a count.

## Not in scope
- Alarms and measurements (T44, T47).
