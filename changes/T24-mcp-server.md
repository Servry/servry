---
type: added
pr: 71
breaking: false
---
MCP server for AI agents at `/mcp` (Model Context Protocol 2026-07-28, and 2025-11-25 and earlier through `initialize`): tools to list tables, search, read, create and change records, read the timeline, explain access and list work. An agent signs in with an API token or OIDC access token, works under exactly that user's permissions, and its changes show `via: mcp` in the timeline. See `docs/mcp.md`.
