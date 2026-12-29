---
type: changed
pr: 129
breaking: false
---
Accounts, contacts and contracts are now a module of their own, `customer-data`, so an installation can manage customers without Case Management: `SERVRY_MODULES=customer-data` (Helm: `servry.modules`). `crm-connectors` now needs only `customer-data`. A selection that names `case-management` brings `customer-data` along, so existing installations need no change. Data, field names, REST paths, permissions and event types stay the same; `/api/meta` and the permission rules now name `customer-data` as the module of these tables. See `packages/customer-data/README.md`.
