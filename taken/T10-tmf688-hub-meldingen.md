# T10 — TMF688 en `/hub`: abonnementen en meldingen

status: review
door: Claude
oplevering: Servry 1.0 · mijlpaal TM Forum-rand
afhankelijk van: T08

## Doel
Systemen kunnen zich abonneren op wijzigingen via de TM Forum-manier (`POST /hub`), en krijgen meldingen in het TMF-formaat.

## Scope
- `POST /hub` en `DELETE /hub/{id}` per TMF-API (minstens TMF621), met `callback` en optioneel `query`.
- Tabel met abonnementen; de abonnee is de ingelogde gebruiker.
- Meldingen uit dezelfde outbox als de CloudEvents: `TroubleTicketCreateEvent`, `TroubleTicketStateChangeEvent`, `TroubleTicketAttributeValueChangeEvent`, `TroubleTicketDeleteEvent` (namen volgens de gekozen versie).
- **Rechten bij aflevering:** een melding gaat alleen naar abonnees die het record op dat moment mogen lezen, en alleen met de velden die zij mogen zien.
- **Beveiliging van de callback:** alleen `https` (behalve lokaal in ontwikkelmodus), geen privé- of loopback-adressen tenzij expliciet toegestaan (tegen SSRF), time-outs, en opnieuw proberen met backoff zoals de bestaande dispatcher.

## Acceptatiecriteria
- Tests: abonneren, melding ontvangen, opzeggen; een abonnee zonder leesrecht krijgt niets; verborgen velden ontbreken.
- Test: een callback naar een privé-adres wordt geweigerd.
- docs/08 en docs/09 bijgewerkt.
