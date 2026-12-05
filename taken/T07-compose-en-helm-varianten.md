# T07 — Compose and Helm: simple variant and connector variant

status: open
door: —
oplevering: Servry 1.0 · milestone production-ready
afhankelijk van: T04

## Goal
Both ways of setting up from [docs/09](../docs/09-doelarchitectuur-en-opleveringen.md#database-eenvoudig-of-met-connector) are ready to use.

## Scope
- **`compose.yaml`** in the root: Servry plus PostgreSQL (simple). The password through a `.env` that is not in git; volumes for the data.
- **Helm** `database.mode: simple | connector`:
  - `simple`: creates a CloudNativePG `Cluster` if that CRD exists (`.Capabilities.APIVersions.Has "postgresql.cnpg.io/v1"`), otherwise one simple PostgreSQL StatefulSet with a Service and a generated password in a Secret (stable across upgrades through `lookup`);
  - `connector`: `database.url` (without a password) and `database.existingSecret`, as `servry setup` writes them.
- SQLite in Helm only as an explicit choice for trying Servry.
- Documentation: installation in three steps per variant.

## Acceptance criteria
- `helm lint` and `helm template` green for `simple` (with and without CloudNativePG) and `connector`.
- `docker compose config` (or `podman compose config`) is valid.
- No passwords in values files or in git.
