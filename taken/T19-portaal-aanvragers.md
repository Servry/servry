# T19 — Portaal voor aanvragers

status: open
door: —
oplevering: Servry 1.0 · mijlpaal werkplek en kanalen
afhankelijk van: T17

## Doel
Contactpersonen (aanvragers) kunnen in de webinterface hun zaken zien, nieuwe zaken melden en reageren.

## Scope
- Een eigen weergave in `apps/web` voor gebruikers met de rol `customer`: mijn zaken, nieuwe zaak, zaak bekijken, reageren.
- Alleen openbare notities zichtbaar (interne notities blijven verborgen via het bestaande beleid).
- Zoeken in de kennisbank zodra T21 er is (anders weglaten).
- Toegankelijk (toetsenbord, schermlezer, contrast).

## Acceptatiecriteria
- Tests op API-niveau voor wat een aanvrager wel en niet ziet.
- Geen nieuwe rechten buiten het bestaande beleid van Case Management, tenzij in de pull request toegelicht.
