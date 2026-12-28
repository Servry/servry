# T48 — Service problems and affected customers

status: open
owner: —
release: Servry 2.0 · service assurance, phase 1
depends on: T47

## Goal
An outage is a record of its own, with the affected services, customers and cases.

## Scope
- A service problem record with status, cause, affected services and linked cases; created from a group of alarms or by a person.
- The list of affected customers follows the outage as it grows or shrinks, and keeps who was affected earlier.
- Open a proactive case for affected accounts that are configured for it, without duplicates.
- Resolve only when measurements show that the services work again, or when a person states why.
- TMF656 Service Problem Management as the API edge; choose the version against the published OpenAPI file.

## Acceptance criteria
- The list of affected customers is right for every simulated outage, also when it changes.
- A new case from an affected customer is linked to the open problem.
- Status changes emit CloudEvents.

## Not in scope
- Root cause analysis by an agent (T53), and problem management for IT (ITSM).
