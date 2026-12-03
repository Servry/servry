# T07 — Compose en Helm: eenvoudige variant en connectorvariant

status: open
door: —
oplevering: Servry 1.0 · mijlpaal productieklaar
afhankelijk van: T04

## Doel
Beide manieren van opzetten uit [docs/09](../docs/09-doelarchitectuur-en-opleveringen.md#database-eenvoudig-of-met-connector) zijn kant-en-klaar.

## Scope
- **`compose.yaml`** in de root: Servry plus PostgreSQL (eenvoudig). Wachtwoord via een `.env` die niet in git staat; volumes voor de data.
- **Helm** `database.mode: simple | connector`:
  - `simple`: maakt een `Cluster` van CloudNativePG als die CRD bestaat (`.Capabilities.APIVersions.Has "postgresql.cnpg.io/v1"`), anders één eenvoudige PostgreSQL-StatefulSet met Service en een gegenereerd wachtwoord in een Secret (stabiel bij upgrades via `lookup`);
  - `connector`: `database.url` (zonder wachtwoord) en `database.existingSecret`, zoals `servry setup` die schrijft.
- SQLite in Helm alleen nog als expliciete keuze om te proberen.
- Documentatie: installeren in drie stappen per variant.

## Acceptatiecriteria
- `helm lint` en `helm template` groen voor `simple` (met en zonder CloudNativePG) en `connector`.
- `docker compose config` (of `podman compose config`) is geldig.
- Geen wachtwoorden in values-bestanden of in git.
