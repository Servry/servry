---
type: added
pr: 30
---
TMF621 subscriptions: external systems can register a callback with `POST /tmf-api/troubleTicket/v5/hub` and receive TM Forum trouble ticket events (create, status change, attribute value change, delete). Each notification only goes to subscribers who may read the ticket at delivery time, with only the fields they may see. Callbacks must use https and may not point to private or loopback addresses unless `SERVRY_TMF_HUB_ALLOW_PRIVATE=1` is set.
