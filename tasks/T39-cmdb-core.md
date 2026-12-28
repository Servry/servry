# T39 — CMDB and service model in Core

status: open
owner: —
release: Servry 2.0 · service assurance, phase 0
depends on: T38, T40

## Goal
Servry keeps configuration items and services according to the [open service model](../docs/11-service-model.md), so it knows which service each customer has.

## Scope
- The tables `configuration_item`, `ci_class`, `ci_identifier`, `ci_data_source` and `location`, with the classes of `spec/service-model/v1/` seeded as configuration. A unique index option in the schema for `ci_identifier` and, later, `ci_relation`.
- Validation of `attributes` against the class schema and of the party rule for `service_instance`.
- Policies: customers see their own CIs (account, child accounts, contact) through REST, TMF and MCP alike.
- TMF638 Service Inventory and TMF639 Resource Inventory; choose v4 or v5 per API and check the mapping against the OpenAPI file.
- The link from a case to a service and a CI, and which module declares it.
- Documentation and demo data: consumers with an internet service.

This is a large task; split it into several pull requests when it starts.

## Acceptance criteria
- Tests on all three databases: validation per class, the party rule, and access for a customer and an agent.
- A customer has an internet service in the register and sees only their own service.
- TMF638/639 contract tests against the chosen OpenAPI files.
- An upgrade from the last 1.x release creates the tables without a numbered migration.

## Not in scope
- Relations and impact analysis (T41), identification, reconciliation and import (T43), alarm correlation (T47) and service problems (T48).
- Discovery (Bridge) and consuming TMF638/639 from another system.
