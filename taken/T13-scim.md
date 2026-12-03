# T13 — SCIM 2.0 voor gebruikers en groepen

status: open
door: —
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: T01

## Doel
Identiteitsbeheer (Entra, Keycloak, ...) kan gebruikers en groepen automatisch aanmaken, wijzigen en uitzetten.

## Scope
- `/scim/v2/Users` en `/scim/v2/Groups` volgens RFC 7643 en 7644, met de subset die Entra en Keycloak gebruiken: `userName`, `name`, `emails`, `active`, `externalId`; groepen met `displayName` en `members`.
- Filters `userName eq "..."` en `externalId eq "..."`, paginering (`startIndex`, `count`), PATCH (`add`, `replace`, `remove`).
- Eigen bearer-token voor SCIM (alleen de hash opslaan, zoals bij API-tokens).
- Wijzigingen via `RecordService` met de tijdlijn (actor: SCIM).
- Uitzetten (`active: false`) blokkeert inloggen direct.

## Acceptatiecriteria
- Tests voor elke operatie, inclusief de foutformaten van SCIM.
- Documentatie voor Entra en Keycloak.
