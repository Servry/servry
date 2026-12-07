# T33 — Agent observability and limits

status: open
owner: —
release: Servry 1.x · agents as colleagues
depends on: T30

## Goal
Administrators can see what agents do in Servry and bound it, with standard tooling instead of a vendor-specific control tower.

## Scope
- Spans and metrics for MCP and A2A calls following the OpenTelemetry semantic conventions for generative AI and MCP (check the current status on opentelemetry.io), with the agent user as an attribute.
- Prometheus metrics per agent user: calls, changes, refusals by the access-control model, proposals confirmed and rejected (T31).
- Rate limits per agent user (calls and changes per period), set in configuration as code; over the limit the API answers with a standard error and nothing changes.
- No prompts, record contents or secrets in spans, metrics or logs (AGENTS.md requirement 9).

## Acceptance criteria
- Tests: spans and metrics carry the expected attributes; a limit stops further changes and is reported in the metrics.
- Documentation in `docs/operations.md` and `docs/mcp.md`.
