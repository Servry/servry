## Taak

<!-- Bijv. T02, met link naar het taakbestand in taken/ -->

## Wat en waarom

## Hoe getest

- [ ] `npm test` is groen
- [ ] `npm run regels` is groen
- [ ] Nieuwe code heeft eigen tests
- [ ] Change file in `changes/` (see `changes/README.md`), or the `no-changelog` label for a change nobody running Servry would notice
- [ ] Integratietests gedraaid (welke database en versie?):

## Controle op de afspraken uit AGENTS.md

- [ ] Geen npm-afhankelijkheden
- [ ] Alle toegang tot records via `RecordService` en het rechtenmodel
- [ ] SQL alleen met parameters
- [ ] Geen geheimen in code, configuratie of logs
- [ ] Only open, vendor-neutral standards at integration points; integration contracts preserved: changes reachable via the REST API and emitted as CloudEvents, no breaking change to event types or payloads (or noted below)
- [ ] Documentatie bijgewerkt waar de taak dat vraagt
- [ ] Taakbestand op `status: review`

## Open vragen
