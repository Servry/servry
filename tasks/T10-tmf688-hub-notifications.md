# T10 — TMF688 and `/hub`: subscriptions and notifications

status: done
owner: Claude
release: Servry 1.0 · milestone TM Forum edge
depends on: T08

## Goal
Systems can subscribe to changes the TM Forum way (`POST /hub`), and receive notifications in the TMF format.

## Scope
- `POST /hub` and `DELETE /hub/{id}` per TMF API (at least TMF621), with `callback` and optionally `query`.
- A table of subscriptions; the subscriber is the signed-in user.
- Notifications from the same outbox as the CloudEvents: `TroubleTicketCreateEvent`, `TroubleTicketStateChangeEvent`, `TroubleTicketAttributeValueChangeEvent`, `TroubleTicketDeleteEvent` (names according to the chosen version).
- **Permissions on delivery:** a notification only goes to subscribers who may read the record at that moment, and only with the fields they may see.
- **Callback security:** only `https` (except locally in development mode), no private or loopback addresses unless explicitly allowed (against SSRF), timeouts, and retries with backoff like the existing dispatcher.

## Acceptance criteria
- Tests: subscribe, receive a notification, unsubscribe; a subscriber without read permission gets nothing; hidden fields are missing.
- Test: a callback to a private address is refused.
- docs/08 and docs/09 updated.
