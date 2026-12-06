# T19 — Portal for requesters

status: review
owner: Claude
release: Servry 1.0 · milestone workspace and channels
depends on: T17

## Goal
Contacts (requesters) can see their cases in the web interface, report new cases and reply.

## Scope
- An own view in `apps/web` for users with the `customer` role: my cases, new case, view case, reply.
- Only public notes are visible (internal notes stay hidden through the existing policies).
- Search in the knowledge base once T21 exists (leave it out otherwise).
- Accessible (keyboard, screen reader, contrast).

## Acceptance criteria
- Tests at API level for what a requester can and cannot see.
- No new permissions outside the existing Case Management policies, unless explained in the pull request.
