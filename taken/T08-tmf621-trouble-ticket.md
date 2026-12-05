# T08 — TMF621 Trouble Ticket op zaken

status: review
door: Claude
oplevering: Servry 1.0 · mijlpaal TM Forum-rand
afhankelijk van: T01

## Doel
Zaken (`case`) zijn bereikbaar als TM Forum TMF621 Trouble Ticket, zodat Servry herkenbaar in te pluggen is in een telco-landschap ([beslissing 9](../docs/06-risicos-en-beslissingen.md)).

## Scope
- Nieuw pakket `packages/tmf-api` (`@servry/tmf-api`) met een gedeelde basis voor alle TMF-API's: routes onder `/tmf-api/<api>/v<versie>/...`, foutformaat (`code`, `reason`, `message`, `status`, `@type: "Error"`), `fields=`-selectie, `offset`/`limit`, headers `X-Total-Count` en `X-Result-Count`, filters op attributen, `href` en `@type`/`@baseType`.
- **Versie:** versie 5 als TMF621 v5 beschikbaar is, anders 4 (zie de open punten in docs/09). Gebruik de OpenAPI-specificatie van TM Forum (Apache 2.0) als bron.
- **Vertaling** `case` ↔ `TroubleTicket`:
  - `number`/`id`, `subject` → `name`, `description`, `priority`, `channel`, `created_at` → `creationDate`, `updated_at` → `lastUpdate`, `resolution_due` → `expectedResolutionDate`, `resolved_at` → `resolutionDate`;
  - status: `new` → `acknowledged`, `in_progress` → `inProgress`, `awaiting_customer` → `pending`, `resolved` → `resolved`, `closed` → `closed`, `cancelled` → `cancelled`;
  - `statusChange` uit de tijdlijn; `note` uit `case_note`; `relatedParty` naar account en contactpersoon (de Party-resources volgen in T09).
- **GET** (lijst en één), **POST**, **PATCH** (`application/merge-patch+json`). DELETE alleen als het beleid het toestaat.
- **Rechten:** alles via `RecordService` met de ingelogde gebruiker; wat iemand in Servry niet mag zien of wijzigen, mag hij via TMF621 ook niet.

## Acceptatiecriteria
- Contracttests op basis van de voorbeelden uit de specificatie (aanmaken, zoeken met filters en `fields`, status wijzigen, notitie toevoegen).
- Rechtentests: een klant ziet via TMF621 alleen zijn eigen tickets, en velden die verborgen zijn, komen niet mee.
- De kaart in docs/09 bijgewerkt met de gekozen versie.

## Niet doen
- Geen meldingen of `/hub` (T10). Geen Party-resources (T09).
