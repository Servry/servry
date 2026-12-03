# T20 — Notificaties

status: open
door: —
oplevering: Servry 1.0 · mijlpaal werkplek en kanalen
afhankelijk van: T18

## Doel
Gebruikers krijgen een melding bij toewijzing, statuswijziging en een reactie van de andere partij: in de webinterface en per e-mail.

## Scope
- Tabel `notification` (gebruiker, soort, record, gelezen op); aangemaakt door hooks.
- API: lijst, als gelezen markeren. Iedereen ziet alleen zijn eigen notificaties.
- E-mail via T18, met voorkeuren per gebruiker.
- Webinterface: een bel met het aantal ongelezen.

## Acceptatiecriteria
- Tests: wie krijgt welke notificatie; niemand krijgt notificaties over records die hij niet mag lezen.
