# T15 — Configuratie als code: exporteren en importeren

status: open
door: —
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: T01

## Doel
Configuratie (SLA-beleid, groepen, connectoren, later velden en regels) is te exporteren naar bestanden in git en terug te zetten, met eerst een voorbeeld van de wijzigingen.

## Scope
- Tabellen geven met `config: true` in hun definitie aan dat ze configuratie zijn.
- `servry config export <map>`: één JSON-bestand per tabel, stabiel gesorteerd, zonder geheime velden.
- `servry config import <map> --dry-run`: toont wat er bijkomt, verandert en verdwijnt; zonder `--dry-run` voert het dat uit in één transactie, via `RecordService` met de tijdlijn.
- Records die in de export ontbreken worden standaard niet verwijderd (alleen met `--prune`).

## Acceptatiecriteria
- Tests: export → import op een lege database geeft dezelfde configuratie; `--dry-run` verandert niets; geheime velden komen nooit in de export.
- Documentatie in docs/03 (configuratie als code).
