---
type: added
pr: 75
breaking: false
---
Attachments on any record, such as a case: `GET/POST /api/t/<table>/<id>/attachments`, `GET /api/attachments/<id>/content` and `DELETE /api/attachments/<id>`. Whoever may read the record may download its files, and whoever may change it may add and remove them. Files are stored in S3-compatible object storage (`SERVRY_ATTACHMENTS_S3_*`, with Servry's own Signature V4 client) or in a folder on disk; a SQLite installation uses an `attachments` folder next to the database file. Downloads are always sent as attachments with `nosniff` and a sandbox policy. The case page has a Files section. See `docs/attachments.md`.
