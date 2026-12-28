# T45 — Service health per customer service

status: open
owner: —
release: Servry 2.0 · service assurance, phase 1
depends on: T41, T44

## Goal
One verdict per service, with the reason: working, degraded, not working or unknown.

## Scope
- Derive the health of a service instance from the states of the parts it depends on.
- Keep the reason and the history of changes; a change emits a CloudEvent.
- TMF657 Service Quality Management as the API edge; choose the version against the published OpenAPI file.

## Acceptance criteria
- The verdict is right for every failure the simulator can produce.
- A missing or stale measurement gives `unknown`, never `working`.
- The reason names the part and the measurement behind it.

## Not in scope
- Service level reporting over longer periods.
