# T17 — Wachtrijen en "mijn werk" over modules heen

status: open
door: —
oplevering: Servry 1.0 · mijlpaal werkplek en kanalen
afhankelijk van: T01

## Doel
Eén lijst "mijn werk" en wachtrijen per groep, over alle tabellen met werkitems heen (nu zaken; later incidenten, werkorders), gesorteerd op SLA.

## Ontwerp
- Een tabel geeft in zijn definitie aan dat het een werkitem is, met een vertaling naar gedeelde velden: `task: { assignedTo, group, priority, status, due, open: [...] }`.
- De kern bouwt de lijst als `UNION ALL` van per tabel gefilterde queries, elk met het **eigen rechtenfilter** van die tabel (`sqlFilter`). Zo zijn de rechten altijd juist en is er geen kopie van de gegevens nodig.
- API: `GET /api/work?view=mine|group:<id>|unassigned` met paginering en sortering op `due`.

## Scope
- De gedeelde velden in `case` aangeven.
- API en tests.
- Webinterface: een weergave "Mijn werk" en wachtrijen per groep.

## Acceptatiecriteria
- Tests: iemand ziet alleen werkitems die hij mag lezen; sortering op deadline; lege groep.
- Prestatietest met 100.000 zaken: p95 onder 1 seconde op SQLite en PostgreSQL.
