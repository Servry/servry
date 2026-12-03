# T24 — MCP-server voor AI-agents

status: open
door: —
oplevering: Servry 1.0 · mijlpaal werkplek en kanalen
afhankelijk van: T01

## Doel
AI-agents werken via het Model Context Protocol met Servry, onder dezelfde rechten en audit als mensen.

## Scope
- Endpoint `/mcp` met het Streamable HTTP-transport en JSON-RPC 2.0 volgens de actuele MCP-specificatie (controleer de versie op modelcontextprotocol.io).
- `initialize`, `tools/list`, `tools/call`. Tools: tabellen tonen, records zoeken en lezen, aanmaken, wijzigen, tijdlijn, toegang uitleggen.
- Inloggen met een API-token (later OIDC uit T12). Elke actie onder die gebruiker; in de tijdlijn staat `via: mcp`.
- Beschrijvingen van tools in begrijpelijke taal; invoer valideren met het schema.

## Acceptatiecriteria
- Tests: een agent zonder recht kan niets lezen of wijzigen; acties staan in de tijdlijn met `via: mcp`.
- Documentatie: een agent koppelen.
