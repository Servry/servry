# T08 — TMF621 Trouble Ticket on cases

status: klaar
door: Claude
oplevering: Servry 1.0 · milestone TM Forum edge
afhankelijk van: T01

## Goal
Cases (`case`) are reachable as TM Forum TMF621 Trouble Tickets, so that Servry plugs into a telecom landscape in a recognisable way ([decision 9](../docs/06-risicos-en-beslissingen.md)).

## Scope
- New package `packages/tmf-api` (`@servry/tmf-api`) with a shared foundation for all TMF APIs: routes under `/tmf-api/<api>/v<version>/...`, error format (`code`, `reason`, `message`, `status`, `@type: "Error"`), `fields=` selection, `offset`/`limit`, the headers `X-Total-Count` and `X-Result-Count`, attribute filters, `href` and `@type`/`@baseType`.
- **Version:** version 5 if TMF621 v5 is available, otherwise 4 (see the open points in docs/09). Use the TM Forum OpenAPI specification (Apache 2.0) as the source.
- **Mapping** `case` ↔ `TroubleTicket`:
  - `number`/`id`, `subject` → `name`, `description`, `priority`, `channel`, `created_at` → `creationDate`, `updated_at` → `lastUpdate`, `resolution_due` → `expectedResolutionDate`, `resolved_at` → `resolutionDate`;
  - status: `new` → `acknowledged`, `in_progress` → `inProgress`, `awaiting_customer` → `pending`, `resolved` → `resolved`, `closed` → `closed`, `cancelled` → `cancelled`;
  - `statusChange` from the timeline; `note` from `case_note`; `relatedParty` to the account and contact (the Party resources follow in T09).
- **GET** (list and single), **POST**, **PATCH** (`application/merge-patch+json`). DELETE only if the policy allows it.
- **Permissions:** everything through `RecordService` with the signed-in user; what someone may not see or change in Servry, they may not see or change through TMF621 either.

## Acceptance criteria
- Contract tests based on the examples from the specification (create, search with filters and `fields`, change status, add a note).
- Permission tests: a customer sees only their own tickets through TMF621, and hidden fields are not included.
- The map in docs/09 updated with the chosen version.

## Not in scope
- No notifications or `/hub` (T10). No Party resources (T09).
