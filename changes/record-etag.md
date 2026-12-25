---
type: added
pr: 118
breaking: false
---
Two people who edit the same record no longer overwrite each other without a warning. The web interface keeps both changes when they are in different fields, and otherwise shows what the other person saved and lets you choose. In the REST API, a single record has an `ETag`, and `PATCH` with `If-Match` answers 412 when the record changed in the meantime; requests without `If-Match` work as before.
