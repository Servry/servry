# T24 — MCP server for AI agents

status: open
door: —
oplevering: Servry 1.0 · milestone workspace and channels
afhankelijk van: T01

## Goal
AI agents work with Servry through the Model Context Protocol, under the same permissions and audit as people.

## Scope
- Endpoint `/mcp` with the Streamable HTTP transport and JSON-RPC 2.0 according to the current MCP specification (check the version on modelcontextprotocol.io).
- `initialize`, `tools/list`, `tools/call`. Tools: list tables, search and read records, create, update, timeline, explain access.
- Sign-in with an API token (later OIDC from T12). Every action runs as that user; the timeline shows `via: mcp`.
- Tool descriptions in plain language; validate input against the schema.

## Acceptance criteria
- Tests: an agent without permission can read or change nothing; actions are in the timeline with `via: mcp`.
- Documentation: connecting an agent.
