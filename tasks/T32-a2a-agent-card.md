# T32 — A2A: agents pick up work from queues

status: open
owner: —
release: Servry 1.x · agents as colleagues
depends on: T30

## Goal
Agents that speak the [Agent2Agent protocol](https://a2a-protocol.org) (A2A, a Linux Foundation project) can find Servry and hand work to it or take work from it, just as staff work from queues.

## Scope
- An Agent Card at the well-known path in the current A2A specification (check the version on a2a-protocol.org), describing what Servry offers and how to sign in (API token or OIDC, as for the REST API and MCP).
- A2A tasks mapped onto Servry records: an incoming A2A task creates a case or task in a queue; its status follows the record.
- Same permissions and audit as the REST API; the timeline shows `via: a2a`.
- Implemented in the project without npm dependencies (AGENTS.md requirement 1).

## Acceptance criteria
- Tests: the Agent Card validates against the specification; an A2A client without permission can create or read nothing; status changes of the record reach the A2A task.
- Documentation: connecting an agent through A2A.

## Open questions
- Which A2A transport bindings to support first (JSON-RPC over HTTP is the likely start); decide in the pull request and choose the cautious option.
