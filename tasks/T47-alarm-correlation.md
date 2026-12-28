# T47 — Alarm correlation

status: open
owner: —
release: Servry 2.0 · service assurance, phase 1
depends on: T41, T44

## Goal
Many alarms about one broken part become one problem.

## Scope
- An alarm record with source, severity, first and last occurrence and the CI it concerns, fed by the existing alert intake.
- Group alarms by time and by a shared part in the service model; a person can split or merge a group.
- TMF642 Alarm Management as the API edge; choose the version against the published OpenAPI file.

## Acceptance criteria
- A hundred alarms from one broken part give one group.
- Two unrelated outages at the same time stay separate.
- The existing route from an alert to a case keeps working for installations without the service model.

## Not in scope
- Machine learning, and storing raw alarms for the long term.
