# T31 — Propose and confirm: a person approves an agent's change

status: open
owner: —
release: Servry 1.x · agents as colleagues
depends on: T30

## Goal
An agent can propose a change to a record, and a person with the right permissions confirms or rejects it. This puts [risk 9](../docs/06-risks-and-decisions.md) ("always a person who confirms") into the product.

## Scope
- A proposal holds the target record, the proposed field values and a short reason. It is a record itself, so the access-control model, the timeline and the REST API apply.
- Confirming applies the change as the confirming person, with a reference to the proposal and the agent; rejecting keeps the record unchanged.
- MCP tool to propose a change; REST endpoints to list, confirm and reject; CloudEvents for proposed, confirmed and rejected.
- Proposals appear in queues and "my work" (T17) for the people who may confirm them.
- Per table, an administrator can choose that changes by agent users always go through a proposal (configuration as code).

## Acceptance criteria
- Tests: a proposal never changes the record before confirmation; a person without permission to change the record cannot confirm it; the confirmed change is checked against the permissions of the confirming person at that moment.
- Documentation in `docs/mcp.md`.

## Not in scope
- Multi-step approval flows; these belong to the workflow engine in Servry 2.0.
