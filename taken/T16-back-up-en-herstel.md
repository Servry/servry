# T16 — Back-up en herstel

status: open
door: —
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: T07

## Doel
Voor elke manier van opzetten is er een geteste, beschreven procedure voor back-up en herstel.

## Scope
- **Eenvoudig in Kubernetes:** back-ups van CloudNativePG naar S3-compatibele opslag (geplande back-ups, herstel naar een tijdstip) via Helm-values.
- **Eenvoudig met Compose:** een `pg_dump`-voorbeeld en herstel.
- **SQLite (proberen):** `servry backup <bestand>` via `VACUUM INTO`.
- **Connectorvariant:** beschrijven dat de eigenaar van de database verantwoordelijk is, en wat Servry nodig heeft.
- **Na herstel:** gebeurtenissen in de outbox kunnen opnieuw worden verstuurd; beschrijf dat afnemers op `id` moeten ontdubbelen.

## Acceptatiecriteria
- Elke procedure is minstens één keer echt uitgevoerd (beschrijf in de pull request hoe).
- Documentatie in een nieuw beheerhoofdstuk.
