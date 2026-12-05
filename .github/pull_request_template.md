## Taak

<!-- Bijv. T02, met link naar het taakbestand in taken/ -->

## Wat en waarom

## Hoe getest

- [ ] `npm test` is groen
- [ ] `npm run regels` is groen
- [ ] Nieuwe code heeft eigen tests
- [ ] Integratietests gedraaid (welke database en versie?):

## Controle op de afspraken uit AGENTS.md

- [ ] Geen npm-afhankelijkheden
- [ ] Alle toegang tot records via `RecordService` en het rechtenmodel
- [ ] SQL alleen met parameters
- [ ] Geen geheimen in code, configuratie of logs
- [ ] Use only open, vendor-neutral standards at integration points. For new or changed records, fields and state transitions intended for documented external integrations, verify authorized REST access and emission of the corresponding CloudEvents. Preserve existing permissions and tenant boundaries. Keep internal-only records, fields, transitions and notes out of public responses and event payloads. Describe any compatibility changes below.
- [ ] Documentatie bijgewerkt waar de taak dat vraagt
- [ ] Taakbestand op `status: review`

## Open vragen
