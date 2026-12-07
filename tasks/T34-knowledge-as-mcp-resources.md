# T34 — Knowledge and resolved cases as MCP resources

status: open
owner: —
release: Servry 2.0 · AI layer
depends on: T21, T24

## Goal
Any agent can use Servry's knowledge base and resolved cases as context, without Servry choosing an AI provider or model.

## Scope
- MCP resources (and search through a tool) for knowledge articles and resolved cases, filtered by the access-control model for the signed-in user.
- Optional semantic search through the AI layer of Servry 2.0 (AI gateway with EU or local models); without it, the existing text search is used.
- Any index is a supplement that can be rebuilt from the SQL database ([decision 11](../docs/06-risks-and-decisions.md)); results go through the access-control model again when they are opened.

## Acceptance criteria
- Tests: an agent only receives articles and cases its user may see; the feature works without any AI provider configured.
- Documentation in `docs/mcp.md`.
