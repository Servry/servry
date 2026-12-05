# T13 — SCIM 2.0 for users and groups

status: open
door: —
oplevering: Servry 1.0 · milestone production-ready
afhankelijk van: T01

## Goal
Identity management (Entra, Keycloak, ...) can create, change and deactivate users and groups automatically.

## Scope
- `/scim/v2/Users` and `/scim/v2/Groups` according to RFC 7643 and 7644, with the subset Entra and Keycloak use: `userName`, `name`, `emails`, `active`, `externalId`; groups with `displayName` and `members`.
- Filters `userName eq "..."` and `externalId eq "..."`, paging (`startIndex`, `count`), PATCH (`add`, `replace`, `remove`).
- An own bearer token for SCIM (store only the hash, as with API tokens).
- Changes through `RecordService` with the timeline (actor: SCIM).
- Deactivating (`active: false`) blocks sign-in immediately.

## Acceptance criteria
- Tests for every operation, including the SCIM error formats.
- Documentation for Entra and Keycloak.
