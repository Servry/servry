# T05 — Meerdere replica's: vergrendeling voor outbox en migraties

status: open
door: —
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: T04, T29

## Doel
Met PostgreSQL of MySQL kunnen meerdere Servry-pods tegelijk draaien.

## Scope
- **Dispatcher van de outbox:** alleen één replica levert tegelijk af, zodat de volgorde behouden blijft. Gebruik een lease in de tabel `_lease` (`name`, `owner`, `until`): een replica neemt of verlengt de lease met één `UPDATE ... WHERE owner = ? OR until < ?`; werkt in elk dialect.
- **Migraties:** bij gelijktijdig opstarten migreert er één tegelijk (`pg_advisory_lock` in PostgreSQL, `GET_LOCK` in MySQL, op één vaste verbinding).
- **Helm:** meer dan één replica toestaan zodra de database niet SQLite is (`RollingUpdate`, PodDisruptionBudget). Met SQLite blijft de chart weigeren.
- Readiness meldt pas `ok` na een geslaagde migratie.

## Acceptatiecriteria
- Test met twee platforms op dezelfde database: maar één levert af, en na het stoppen van de eerste neemt de tweede het binnen de looptijd van de lease over.
- Test: twee gelijktijdige migraties eindigen zonder fout en met één schema.
- `helm lint` groen; docs/08 bijgewerkt.
