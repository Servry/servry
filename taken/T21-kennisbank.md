# T21 — Kennisbank

status: open
door: —
oplevering: Servry 1.0 · mijlpaal werkplek en kanalen
afhankelijk van: T01

## Doel
Kennisartikelen voor medewerkers en aanvragers, te koppelen aan zaken.

## Scope
- Nieuw pakket `packages/knowledge` (`@servry/knowledge`): artikel (titel, tekst in Markdown, status concept/gepubliceerd/ingetrokken, doelgroep intern/openbaar, categorie, versie) en een koppeling artikel ↔ zaak.
- Beleid: medewerkers schrijven; gepubliceerde openbare artikelen zijn leesbaar voor aanvragers.
- Zoeken via de bestaande lijst-API (`q`).
- Een kleine, veilige Markdown-weergave in de webinterface (geen ruwe HTML).

## Acceptatiecriteria
- Tests voor beleid en zoeken; een test die laat zien dat HTML in een artikel niet wordt uitgevoerd.
