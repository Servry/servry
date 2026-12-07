# T36 — Search fields for references, with search in the CRM

status: review
owner: Claude
release: Servry 1.0 · milestone workspace and channels
depends on: T35

## Goal
With a million customers a dropdown for account or contact does not work. A reference field becomes a search field, and when the record is not in Servry yet it can be found in the CRM through the connector and taken over on selection.

## Scope
- Web: reference fields (account, contact, and any other reference) use a search-as-you-type field backed by the existing list API with `q`, with paging and only records the user may read. Small tables may keep a list.
- API: a lookup endpoint per reference field (or the list endpoint with `q` and a field list) so external tools get the same search.
- CRM search behind the connector interface: a connector may declare a search mapping (path, query parameter, items, field mapping), the same open JSON/REST approach as the pull mapping, so any CRM with a search API works. Selecting a CRM result upserts the record by `(external_source, external_id)` as the sync does, and emits the usual events.
- Optionally the other way round: a TMF632/TMF629 query against an external party management system through the same interface.

## Acceptance criteria
- Picking a contact for a case in a table of 100,000 contacts responds within the p95 targets of T17.
- A contact that exists only in the (test) CRM is found and taken over with one selection; permissions decide who may do that.
- No vendor-specific code: the CRM search is configured like the pull mapping.

## Not in scope
- Full-text search across all tables.
