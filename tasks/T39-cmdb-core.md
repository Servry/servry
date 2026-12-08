# T39 — CMDB and service model in Core

status: open
owner: —
release: Servry 2.0 · service assurance
depends on: T38

## Goal
Servry keeps configuration items and services according to the [open service model](../docs/11-service-model.md), so an outage can be traced from a resource to the affected offerings and customers.

## Scope
- The tables `configuration_item`, `ci_relation`, `ci_class`, `ci_relation_type`, `ci_identifier`, `ci_data_source` and `location`, with the classes and relation types of `spec/service-model/v1/` seeded as configuration. A unique index option in the schema for `ci_identifier` and `ci_relation`.
- Validation of `attributes` against the class schema, of relation types against their allowed class pairs and limits, and of the party rule for `service_instance`.
- The identification and reconciliation engine, a bulk import endpoint that uses it, the reconciliation queue for ambiguous matches, and the stale-data list.
- Impact analysis over `ci_relation` with recursive CTEs on SQLite, PostgreSQL and MySQL, with a depth limit and cycle protection.
- Policies: customers see their own CIs (account, child accounts, contact) through REST, TMF and MCP alike.
- TMF638 Service Inventory and TMF639 Resource Inventory, provide and consume; choose v4 or v5 per API and check the mapping against the OpenAPI file.
- The link from a case to a service and a CI, and which module declares it.
- Documentation and demo data (a telecom scenario where an access line outage reaches consumer service instances).

## Acceptance criteria
- Tests on all three databases: identification (one match, no match, several matches), reconciliation by priority, impact from a resource to service instances and their accounts and contacts, and access for a customer and an agent.
- TMF638/639 contract tests against the chosen OpenAPI files.
- An upgrade from the last 1.x release creates the tables without a numbered migration.

## Not in scope
- Discovery (Bridge), alarm correlation and service problems (TMF642, TMF656): separate 2.0 tasks.
