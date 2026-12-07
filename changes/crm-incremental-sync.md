---
type: added
pr: 92
breaking: false
---
CRM connectors can pull incrementally: set `since` in an entity's mapping to the CRM's "changed since" query parameter, and each sync after the first fetches only records changed since the previous successful pull (`pull_cursor` on the connector; `?full=true` fetches everything). A pull that reaches the 100-page limit now says so in its result instead of stopping silently, and keeps the cursor so the next sync continues. Accounts and contacts get an index on `external_id`, so synchronising a large CRM no longer scans the table for every record.
