# T43 — Import customers and services

status: open
owner: —
release: Servry 2.0 · service assurance, phase 1
depends on: T39

## Goal
A provider that keeps its own CRM or billing system can load what its customers have into Servry.

## Scope
- The identification and reconciliation engine of the [service model](../docs/11-service-model.md), with `ci_identifier` and `ci_data_source`.
- A bulk import endpoint that uses it, with a dry run and an own user per importer.
- A queue for ambiguous matches that a person resolves, and a list of stale data.

## Acceptance criteria
- Tests on all three databases: one match, no match, several matches, and reconciliation by priority.
- Importing the same data twice creates no duplicates.
- An ambiguous match is never merged automatically.

## Not in scope
- Connectors for one specific CRM or billing product, and network discovery.
