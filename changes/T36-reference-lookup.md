---
type: added
pr: 96
breaking: false
---
Search fields for references (T36): in the web forms, a reference to a table with more than 50 records the user may read becomes a search field that searches as you type, instead of a list that stopped at 200 records. With the CRM connectors, staff who may create accounts or contacts can also search the CRM from that field (`search` in the connector's mapping) and take a record over in one step (`GET /api/connectors/lookup`, `POST /api/connectors/<id>/import`). A synchronised contact without an account in the CRM now becomes a consumer instead of an error.
