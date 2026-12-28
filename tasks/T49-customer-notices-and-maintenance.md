# T49 — Customer notices and planned maintenance

status: open
owner: —
release: Servry 2.0 · service assurance, phase 1
depends on: T48

## Goal
Customers hear about an outage or planned work before they have to ask.

## Scope
- Notices on a service problem through the existing notification and email channels, with a preview before the first notice goes out.
- A maintenance record with a time window and affected parts, also for work announced by a network partner.
- Alarms on parts under maintenance do not open a service problem, unless the work runs over its window.

## Acceptance criteria
- Every affected customer gets one notice per outage and one when it is solved, also after a restart.
- Planned work gives no false outage.
- A notice never reveals another customer.

## Not in scope
- New channels such as SMS.
